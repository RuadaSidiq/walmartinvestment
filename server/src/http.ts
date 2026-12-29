import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import { many, one, pool, type Db } from './db.ts';
import { AppError, bad, denied } from './errors.ts';
import { sha256, token, verifySecret } from './crypto.ts';
import { isProd, config } from './config.ts';
import { audit, type Actor } from './audit.ts';
export type Session = { token_hash: string; user_id?: string; admin_id?: string; mfa_pending: boolean; created_at: Date };
declare global { namespace Express { interface Request { session?: Session; user?: any; admin?: any; perms?: Set<string>; rawBody?: string } } }

export const parse = <S extends z.ZodType>(s: S, v: unknown): z.infer<S> => {
  const r = s.safeParse(v);
  if (!r.success) {
    const fields: Record<string, string> = {};
    for (const i of r.error.issues) fields[i.path.join('.') || '_'] ??= i.message;
    throw new AppError(400, 'validation', Object.values(fields)[0] ?? 'Check the form.', { fields });
  }
  return r.data;
};
export const uuid = (v: unknown) => parse(z.string().uuid('Invalid id'), v);
export const amount = z.number().int('Enter a valid amount').positive('Enter an amount above zero').max(1e13, 'That amount is too large');
export const text = (min: number, max: number, label = 'This field') => z.string().trim().min(min, min === 1 ? `${label} is required` : `${label} needs at least ${min} characters`).max(max, `${label} is too long`);

// In-process limiter. Put a shared store behind this before running more than one instance.
const hits = new Map<string, { n: number; until: number }>();
setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (v.until < t) hits.delete(k); }, 60000).unref();
export function hit(key: string, max: number, seconds: number) {
  const now = Date.now(), h = hits.get(key);
  if (!h || h.until < now) { hits.set(key, { n: 1, until: now + seconds * 1000 }); return; }
  if (++h.n > max) throw new AppError(429, 'rate_limited', 'Too many attempts. Wait a little and try again.');
}
export const limit = (name: string, max: number, seconds: number): RequestHandler => (req, _res, next) => { hit(name + ':' + req.ip, max, seconds); next(); };
export const resetLimits = () => hits.clear();

const cookieName = (k: 'c' | 'a') => (isProd ? '__Host-' : '') + (k === 'c' ? 'cf_session' : 'cf_admin');
function readCookie(req: Request, name: string) {
  for (const p of (req.headers.cookie ?? '').split(';')) { const [k, v] = p.trim().split('='); if (k === name) return v; }
}
const TTL = { c: 12 * 3600, a: 8 * 3600 }, IDLE = { c: 60, a: 30 }; // seconds; minutes
export async function startSession(res: Response, req: Request, c: Db, kind: 'c' | 'a', id: string, mfaPending: boolean) {
  const t = token();
  await c.query(`INSERT INTO sessions(token_hash,user_id,admin_id,mfa_pending,ip,user_agent,expires_at) VALUES ($1,$2,$3,$4,$5,$6, now() + make_interval(secs => $7))`,
    [sha256(t), kind === 'c' ? id : null, kind === 'a' ? id : null, mfaPending, req.ip, String(req.headers['user-agent'] ?? '').slice(0, 200), mfaPending ? 600 : TTL[kind]]);
  res.cookie(cookieName(kind), t, { httpOnly: true, sameSite: 'strict', secure: isProd, path: '/', maxAge: TTL[kind] * 1000 });
}
export const clearSession = (res: Response, kind: 'c' | 'a') => res.clearCookie(cookieName(kind), { httpOnly: true, sameSite: 'strict', secure: isProd, path: '/' });
export async function loadSession(req: Request, kind: 'c' | 'a'): Promise<Session | undefined> {
  const t = readCookie(req, cookieName(kind));
  if (!t) return;
  return one(pool, `UPDATE sessions SET last_seen_at=now() WHERE token_hash=$1 AND expires_at>now()
    AND last_seen_at > now() - make_interval(mins => $2) AND ${kind === 'c' ? 'user_id' : 'admin_id'} IS NOT NULL RETURNING *`, [sha256(t), IDLE[kind]]);
}
const signIn = () => new AppError(401, 'unauthenticated', 'Please sign in.');
export const customerAuth: RequestHandler = async (req, _res, next) => {
  if (req.user) return next();
  const s = await loadSession(req, 'c');
  if (!s || s.mfa_pending) throw signIn();
  req.session = s;
  req.user = await one(pool, 'SELECT u.*, p.first_name, p.last_name, p.account_number, p.kyc_status, p.per_tx_limit_override, p.daily_limit_override, p.limit_overrides, p.restrictions, p.photo, p.discoverable FROM users u JOIN customer_profiles p ON p.user_id=u.id WHERE u.id=$1', [s.user_id]);
  if (req.user.status !== 'active') throw new AppError(403, 'suspended', 'This account is suspended. Contact support.');
  next();
};
/** Nobody starts a transaction before their profile is in and an administrator has approved them. */
export const requireProfile: RequestHandler = (req, _res, next) => {
  if (!['pending', 'approved'].includes(req.user.kyc_status)) throw new AppError(403, 'profile_incomplete', 'Finish your profile before your first transaction.');
  if (req.user.kyc_status === 'pending') throw new AppError(403, 'awaiting_approval', 'Your account is waiting for approval. We will tell you as soon as you can start.');
  next();
};
export const adminAuth: RequestHandler = async (req, _res, next) => {
  const s = await loadSession(req, 'a');
  if (!s || s.mfa_pending) throw signIn();
  const a = await one(pool, 'SELECT * FROM admin_users WHERE id=$1', [s.admin_id]);
  if (a.status !== 'active') throw signIn();
  req.session = s; req.admin = a;
  req.perms = new Set((await many(pool, 'SELECT permission_id FROM role_permissions WHERE role_id=$1', [a.role_id])).map(r => r.permission_id));
  next();
};
export const can = (...perms: string[]): RequestHandler => (req, _res, next) => { if (!perms.some(p => req.perms!.has(p))) throw denied(); next(); };
export const actor = (req: Request): Actor => req.admin ? { type: 'admin', id: req.admin.id, ip: req.ip } : { type: 'customer', id: req.user?.id, ip: req.ip };

/** Cookies are SameSite=Strict; a custom header plus an origin check covers the rest of CSRF. */
export const csrf: RequestHandler = (req, _res, next) => {
  if (['GET', 'HEAD'].includes(req.method)) return next();
  if (req.headers['x-requested-with'] !== 'crestfield') throw denied('Request blocked.');
  const o = req.headers.origin;
  if (o && !config.origins.includes(o) && !(!isProd && /^http:\/\/localhost:\d+$/.test(o))) throw denied('Request blocked.');
  next();
};
export async function requirePin(userId: string, pin: string) {
  // Reserve the attempt first, so parallel guesses cannot slip past the counter.
  const u = await one(pool, `UPDATE users SET failed_pins = failed_pins + 1,
      pin_locked_until = CASE WHEN failed_pins + 1 >= 5 THEN now() + interval '15 minutes' END
    WHERE id=$1 AND pin_hash IS NOT NULL AND (pin_locked_until IS NULL OR pin_locked_until < now()) RETURNING pin_hash, failed_pins`, [userId]);
  if (!u) {
    const r = await one(pool, 'SELECT pin_hash FROM users WHERE id=$1', [userId]);
    throw r.pin_hash ? new AppError(423, 'pin_locked', 'Too many wrong PINs. Try again in 15 minutes.') : new AppError(409, 'pin_missing', 'Create a transaction PIN first.');
  }
  if (!await verifySecret(pin, u.pin_hash)) {
    if (u.failed_pins >= 5) await pool.query('UPDATE users SET failed_pins=0 WHERE id=$1', [userId]);
    throw new AppError(403, 'wrong_pin', u.failed_pins >= 5 ? 'Too many wrong PINs. Try again in 15 minutes.' : `Wrong PIN. ${5 - u.failed_pins} attempts left.`);
  }
  await pool.query('UPDATE users SET failed_pins=0, pin_locked_until=NULL WHERE id=$1', [userId]);
}
export const idemKey = (req: Request) => {
  const k = req.headers['idempotency-key'];
  if (typeof k !== 'string' || !/^[\w-]{8,80}$/.test(k)) throw bad('Missing Idempotency-Key header.', 'idempotency_key');
  return k;
};
/** Builds WHERE clauses with bound parameters. */
export class Where {
  parts: string[] = []; params: unknown[] = [];
  add(sql: string, ...v: unknown[]) { this.parts.push(sql.replace(/\?/g, () => { this.params.push(v.shift()); return '$' + this.params.length; })); return this; }
  get sql() { return this.parts.length ? 'WHERE ' + this.parts.join(' AND ') : ''; }
}
export const like = (s: unknown) => '%' + String(s).trim().replace(/[\\%_]/g, '\\$&') + '%';
export async function page(req: Request, select: string, from: string, w: Where, order: string, size = 25) {
  const p = Math.max(1, Math.min(1e6, Math.floor(Number(req.query.page)) || 1));
  const total = (await one(pool, `SELECT count(*) n FROM ${from} ${w.sql}`, w.params)).n;
  const rows = await many(pool, `SELECT ${select} FROM ${from} ${w.sql} ORDER BY ${order} LIMIT ${size} OFFSET ${(p - 1) * size}`, w.params);
  return { rows, total, page: p, pages: Math.max(1, Math.ceil(total / size)) };
}
const date = /^\d{4}-\d{2}-\d{2}$/;
export const isDate = (v: unknown): v is string => typeof v === 'string' && date.test(v) && !Number.isNaN(Date.parse(v));
export function dateRange(req: Request, w: Where, col: string) {
  if (isDate(req.query.from)) w.add(`${col} >= ?::date`, req.query.from);
  if (isDate(req.query.to)) w.add(`${col} < ?::date + 1`, req.query.to);
}
const PAYING: Record<string, string> = { transfers: 'send', withdrawals: 'withdraw', deposits: 'add', investments: 'invest', kyc: 'profile' };
/** Notes a payment or profile that was refused, so staff can see who needs help. Never the PIN or who it was for. */
async function noteStopped(e: AppError, req: Request) {
  const doing = req.method === 'POST' && req.user && PAYING[/^\/api\/(\w+)$/.exec(req.originalUrl.split('?')[0]!)?.[1] ?? ''];
  if (!doing || ['possible_duplicate', 'idempotency_mismatch', 'idempotency_key', 'unauthenticated'].includes(e.code)) return;
  await audit(pool, actor(req), 'payment.stopped', undefined, { doing, code: e.code, message: e.message, ...(Number.isSafeInteger(req.body?.amount) ? { amount: req.body.amount } : {}) }).catch(x => console.error('note', x));
}
export async function onError(e: any, req: Request, res: Response, _next: NextFunction) {
  if (e instanceof AppError) await noteStopped(e, req);
  if (e instanceof AppError) return void res.status(e.status).json({ error: { code: e.code, message: e.message, ...(e.extra as object) } });
  if (e.type === 'entity.too.large') return void res.status(413).json({ error: { code: 'too_large', message: 'That upload is too large.' } });
  if (e.type === 'entity.parse.failed') return void res.status(400).json({ error: { code: 'invalid', message: 'Invalid request.' } });
  if (e.status === 404) return void res.status(404).json({ error: { code: 'not_found', message: 'Not found.' } }); // missing static file
  console.error(req.method, req.path, e);
  res.status(500).json({ error: { code: 'server_error', message: 'Something went wrong. Nothing was charged.' } });
}
