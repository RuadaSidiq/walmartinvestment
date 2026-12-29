import { Router, type Request } from 'express';
import { z } from 'zod';
import { lock, many, one, pool, tx, type Tx } from './db.ts';
import { actor, adminAuth, amount, can, clearSession, dateRange, idemKey, isDate, like, hit, limit, loadSession, page, parse, startSession, text, uuid, Where } from './http.ts';
import { AppError, bad, conflict, denied, missing } from './errors.ts';
import { ACC, balanceOf, insertTx, newRef, poolCode, post, walletCode } from './ledger.ts';
import { decrypt, hashSecret, sha256, verifySecret, refCode } from './crypto.ts';
import { ADMIN_CODE, fullName, issueAdminCode, passwordLogin, passwordRule, phoneRule, totpRoutes, useCode, useTotp } from './auth.ts';
import { ABILITIES, EXTRA_LIMITS, levelOf, limitsFor, requireRoom, type Ability } from './limits.ts';
import { setPhoto } from './people.ts';
import { audit } from './audit.ts';
import { notify, outbox, templateDefaults, templates } from './notify.ts';
import { fmt } from './money.ts';
import { byHand } from './provider.ts';
import { allSettings, businessDate, getSetting, needsSecond, putSetting, settingsSchema, type Key } from './settings.ts';
import { activate, investmentDetail, INVESTMENT, INVESTMENT_FROM, PRODUCT, TAKEN } from './invest.ts';
import { approvePayout, releasePayout, runReturns } from './returns.ts';
import { buildSchedule } from './calc.ts';
import { ledgerHealth, REPORTS, runReport } from './reports.ts';
import { cell, reportPdf, statementPdf } from './pdf.ts';
import { phoneKey } from './phone.ts';
import { ASKED, asks, requireDemo, SWITCHES } from './access.ts';

export const adminRoutes = Router();
const r = adminRoutes;
r.post('/login', limit('alogin', 20, 900), async (req, res) => {
  const d = parse(z.object({ email: z.string().trim().toLowerCase(), password: z.string().min(1, 'Enter your password').max(128) }), req.body);
  const a = await passwordLogin('admin_users', d.email, d.password);
  if (a.status !== 'active') throw new AppError(403, 'disabled', 'This administrator account is disabled.');
  await startSession(res, req, pool, 'a', a.id, a.totp_enabled);
  if (!a.totp_enabled) await audit(pool, { type: 'admin', id: a.id, ip: req.ip }, 'admin.login');
  res.json({ mfaRequired: a.totp_enabled });
});
r.post('/password/forgot', limit('aforgot', 5, 900), async (req, res) => {
  const { email } = parse(z.object({ email: z.string().trim().toLowerCase().email('Enter a valid email address') }), req.body);
  hit('aforgot:' + email, 4, 3600);
  const a = await one(pool, `SELECT id, email FROM admin_users WHERE email=$1 AND status='active'`, [email]);
  if (a) await tx(c => issueAdminCode(c, a));
  res.json({ ok: true }); // identical whether or not the account exists
});
r.post('/password/reset', limit('areset', 10, 900), async (req, res) => {
  const d = parse(z.object({ email: z.string().trim().toLowerCase(), code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'), password: passwordRule }), req.body);
  const a = await one(pool, `SELECT id, email FROM admin_users WHERE email=$1 AND status='active'`, [d.email]);
  if (!a) throw bad('That code is wrong or has expired.', 'bad_code');
  await useCode(a.id, 'reset', d.code, 'admin_id');
  const h = await hashSecret(d.password);
  await tx(async c => {
    await c.query('UPDATE admin_users SET password_hash=$2, failed_logins=0, locked_until=NULL WHERE id=$1', [a.id, h]);
    await c.query('DELETE FROM sessions WHERE admin_id=$1', [a.id]);
    await outbox(c, 'email', a.email, 'Security alert', 'Your administrator password was changed and all devices were signed out. If this was not you, tell another Super Administrator now.', { live: true, meta: { link: '/admin' } });
    await audit(c, { type: 'admin', id: a.id, ip: req.ip }, 'admin.password_reset');
  });
  res.json({ ok: true });
});
r.post('/login/totp', limit('atotp', 20, 900), async (req, res) => {
  const s = await loadSession(req, 'a');
  if (!s?.mfa_pending) throw new AppError(401, 'unauthenticated', 'Please sign in again.');
  await useTotp('admin_users', s.admin_id!, String(req.body?.code ?? ''));
  await pool.query('DELETE FROM sessions WHERE token_hash=$1', [s.token_hash]);
  await startSession(res, req, pool, 'a', s.admin_id!, false);
  await audit(pool, { type: 'admin', id: s.admin_id, ip: req.ip }, 'admin.login', undefined, { mfa: true });
  res.json({ ok: true });
});
r.post('/logout', async (req, res) => { const s = await loadSession(req, 'a'); if (s) await pool.query('DELETE FROM sessions WHERE token_hash=$1', [s.token_hash]); clearSession(res, 'a'); res.json({ ok: true }); });
r.use(adminAuth);
r.get('/me', async (req, res) => res.json({ id: req.admin.id, roleId: req.admin.role_id, name: req.admin.name, email: req.admin.email, role: (await one(pool, 'SELECT name FROM roles WHERE id=$1', [req.admin.role_id])).name, totpEnabled: req.admin.totp_enabled, permissions: [...req.perms!], today: await businessDate(),
  approvals: await myApprovals(req), waiting: await waiting(req) }));
/** For a Super Administrator, or with the setting off, nothing waits. */
const myApprovals = async (req: Request) => { const a = await getSetting('approvals'); return { ...a, on: a.on && req.admin.role_id !== 'super_admin' }; };
/** What this person can deal with now, for the counts in the menu. */
async function waiting(req: Request) {
  const own = (await myApprovals(req)).on, may = (p: string) => req.perms!.has(p);
  return one(pool, `SELECT CASE WHEN $1 THEN (SELECT count(*) FROM approval_requests WHERE status='pending' AND NOT ($2 AND requested_by=$3)) ELSE 0 END approvals,
    CASE WHEN $4 THEN (SELECT count(*) FROM users u JOIN customer_profiles p ON p.user_id=u.id WHERE p.kyc_status IN ('none','pending') AND NOT u.is_demo AND u.status='active') ELSE 0 END kyc,
    CASE WHEN $5 THEN (SELECT count(*) FROM support_messages WHERE status='open') ELSE 0 END support,
    CASE WHEN $6 THEN (SELECT count(*) FROM transactions WHERE status='pending' AND provider='sandbox' AND metadata ? 'expectedBy') ELSE 0 END bank,
    CASE WHEN $7 THEN (SELECT count(*) FROM info_requests WHERE status='answered') ELSE 0 END info`, [may('treasury.approve'), own, req.admin.id, may('kyc.review'), may('support.answer'), may('treasury.send'), may('customers.sensitive')]);
}
totpRoutes(r, 'admin_users', req => req.admin);
r.post('/security/password', async (req, res) => {
  const d = parse(z.object({ current: z.string().max(128), password: passwordRule }), req.body);
  if (!await verifySecret(d.current, req.admin.password_hash)) throw new AppError(403, 'wrong_password', 'Your current password is not correct.');
  await pool.query('UPDATE admin_users SET password_hash=$2 WHERE id=$1', [req.admin.id, await hashSecret(d.password)]);
  await pool.query('DELETE FROM sessions WHERE admin_id=$1 AND token_hash<>$2', [req.admin.id, req.session!.token_hash]);
  await audit(pool, actor(req), 'security.password_changed'); res.json({ ok: true });
});

// ── Overview ──
r.get('/overview', can('overview.view'), async (_req, res) => {
  const sum = (cond: string) => `coalesce(sum(amount) FILTER (WHERE status='completed' AND ${cond}),0)`;
  const [cu, t, i, y, l, tasks, growth, flows, invested, products, recent] = await Promise.all([
    one(pool, `SELECT count(*) customers, count(*) FILTER (WHERE p.kyc_status='approved') verified, count(*) FILTER (WHERE u.created_at>now()-interval '7 days') new_week FROM users u JOIN customer_profiles p ON p.user_id=u.id`),
    one(pool, `SELECT ${sum(`type='deposit'`)} deposits, ${sum(`type='withdrawal'`)} withdrawals, ${sum(`type LIKE 'transfer%'`)} transfers, ${sum(`type='treasury_credit'`)} sent FROM transactions`),
    one(pool, `SELECT coalesce(sum(principal) FILTER (WHERE status IN ('active','matured','pending_approval')),0) invested, count(*) FILTER (WHERE status='active') active, count(*) FILTER (WHERE status IN ('matured','completed')) matured, coalesce(sum(accrued_return-paid_return) FILTER (WHERE status IN ('active','matured')),0) accrued FROM investments`),
    one(pool, `SELECT coalesce(sum(return_amount+principal_amount) FILTER (WHERE status='paid'),0) paid, coalesce(sum(return_amount+principal_amount) FILTER (WHERE status<>'paid'),0) pending FROM payouts`),
    one(pool, `SELECT coalesce(sum(balance) FILTER (WHERE code LIKE 'wallet:%'),0) wallets, coalesce(sum(balance) FILTER (WHERE type='revenue'),0) revenue, coalesce(sum(balance) FILTER (WHERE code='3000'),0) treasury, coalesce(sum(balance) FILTER (WHERE code='1000'),0) cash FROM ledger_accounts`),
    one(pool, `SELECT (SELECT count(*) FROM users u JOIN customer_profiles p ON p.user_id=u.id WHERE p.kyc_status IN ('none','pending') AND NOT u.is_demo AND u.status='active') kyc, (SELECT count(*) FROM approval_requests WHERE status='pending') approvals, (SELECT count(*) FROM investments WHERE status='pending_approval') investments, (SELECT count(*) FROM payouts WHERE status IN ('awaiting_approval','approved','failed')) payouts, (SELECT count(*) FROM fraud_flags WHERE status='open') fraud, (SELECT count(*) FROM support_messages WHERE status='open') support`),
    many(pool, `SELECT d::date "day", (SELECT count(*) FROM users WHERE created_at<d+interval '1 day') value FROM generate_series(current_date-29,current_date,interval '1 day') d ORDER BY 1`),
    many(pool, `SELECT d::date "day", coalesce(sum(t.amount) FILTER (WHERE t.type='deposit'),0) deposits, coalesce(sum(t.amount) FILTER (WHERE t.type='withdrawal'),0) withdrawals, coalesce(sum(t.amount) FILTER (WHERE t.type LIKE 'transfer%'),0) transfers
      FROM generate_series(current_date-13,current_date,interval '1 day') d LEFT JOIN transactions t ON t.created_at>=d AND t.created_at<d+interval '1 day' AND t.status='completed' GROUP BY d ORDER BY d`),
    many(pool, `SELECT d::date "day", (SELECT coalesce(sum(principal),0) FROM investments WHERE status<>'rejected' AND created_at<d+interval '1 day') value FROM generate_series(current_date-29,current_date,interval '1 day') d ORDER BY 1`),
    many(pool, `SELECT v.name label, sum(i.principal) value FROM investments i JOIN investment_products p ON p.id=i.product_id JOIN investment_product_versions v ON v.id=p.current_version_id WHERE i.status IN ('active','matured','pending_approval') GROUP BY p.id, v.name ORDER BY 2 DESC LIMIT 6`),
    many(pool, `SELECT l.id, l.action, l.actor_type, l.created_at, coalesce(a.name, c.first_name||' '||c.last_name, 'System') who FROM audit_logs l LEFT JOIN admin_users a ON a.id=l.actor_id LEFT JOIN customer_profiles c ON c.user_id=l.actor_id ORDER BY l.id DESC LIMIT 10`),
  ]);
  res.json({ ...cu, ...t, ...i, paid: y.paid, pending: y.pending, ...l, tasks, growth, flows, investedTrend: invested, products, recent, health: await ledgerHealth() });
});

// ── Customers ──
const mask = (u: any, see: boolean) => see ? u : { ...u, email: u.email.replace(/^(.).*(@.*)$/, '$1•••$2'), phone: u.phone && '•••• ' + u.phone.slice(-3) };
const CUSTOMER = 'users u JOIN customer_profiles p ON p.user_id=u.id JOIN wallets w ON w.user_id=u.id JOIN ledger_accounts a ON a.id=w.ledger_account_id';
r.get('/customers', can('customers.view'), async (req, res) => {
  const w = new Where(), q = req.query;
  if (q.q) w.add(`(p.first_name||' '||p.last_name ILIKE ? OR p.account_number ILIKE ? OR u.email = lower(?) OR u.phone = ?)`, like(q.q), like(q.q), String(q.q).trim(), phoneKey(String(q.q)));
  if (q.status) w.add('u.status=?', q.status);
  if (q.kyc) w.add('p.kyc_status=?', q.kyc);
  const out = await page(req, 'u.id, u.email, u.phone, u.status, u.is_demo AS is_sample, u.created_at, p.first_name, p.last_name, p.photo, p.restrictions, p.account_number, p.kyc_status, a.balance', CUSTOMER, w, 'u.created_at DESC');
  res.json({ ...out, rows: out.rows.map(x => mask(x, req.perms!.has('customers.sensitive'))) });
});
r.get('/customers/:id', can('customers.view'), async (req, res) => {
  const id = uuid(req.params.id), see = req.perms!.has('customers.sensitive');
  const u = await one(pool, `SELECT u.id, u.email, u.phone, u.status, u.is_demo AS is_sample, u.created_at, u.email_verified_at, u.phone_verified_at, u.totp_enabled, p.first_name, p.last_name, p.account_number, p.kyc_status, p.per_tx_limit_override, p.daily_limit_override, p.limit_overrides, p.restrictions, p.photo, p.discoverable, p.country, p.city, u.pin_hash IS NOT NULL has_pin,
    greatest(u.locked_until, u.pin_locked_until) > now() locked, (SELECT count(*) FROM sessions s WHERE s.user_id=u.id AND s.expires_at>now()) devices,
    ${see ? 'p.address, p.date_of_birth,' : ''} a.balance, a.id account_id FROM ${CUSTOMER} WHERE u.id=$1`, [id]);
  if (!u) throw missing('Customer not found.');
  const [kyc, tx, entries, inv, activity, flags, notes, files] = await Promise.all([
    many(pool, 'SELECT k.*, a.name reviewer FROM kyc_records k LEFT JOIN admin_users a ON a.id=k.reviewed_by WHERE k.user_id=$1 ORDER BY k.created_at DESC', [id]),
    many(pool, 'SELECT * FROM transactions WHERE user_id=$1 OR counterparty_user_id=$1 ORDER BY created_at DESC LIMIT 50', [id]),
    many(pool, 'SELECT e.id, e.side, e.amount, e.balance_after, j.description, j.created_at, t.reference FROM ledger_entries e JOIN ledger_journals j ON j.id=e.journal_id LEFT JOIN transactions t ON t.id=j.transaction_id WHERE e.account_id=$1 ORDER BY e.id DESC LIMIT 50', [u.account_id]),
    many(pool, `SELECT ${INVESTMENT} FROM ${INVESTMENT_FROM} WHERE i.user_id=$1 ORDER BY i.created_at DESC`, [id]),
    many(pool, `SELECT id, action, details, created_at, ip FROM audit_logs WHERE actor_id=$1 OR (entity_type='customer' AND entity_id=$1::text) ORDER BY id DESC LIMIT 50`, [id]),
    many(pool, 'SELECT * FROM fraud_flags WHERE user_id=$1 ORDER BY id DESC', [id]),
    many(pool, 'SELECT n.id, n.body, n.created_at, a.name who FROM customer_notes n JOIN admin_users a ON a.id=n.admin_id WHERE n.user_id=$1 ORDER BY n.id DESC LIMIT 50', [id]),
    many(pool, 'SELECT id, kyc_id, side FROM identity_files WHERE user_id=$1 ORDER BY side DESC', [id])]);
  if (see) await audit(pool, actor(req), 'customer.sensitive_viewed', ['customer', id]);
  res.json({ customer: mask(u, see), kyc: kyc.map(k => ({ ...k, ssn_enc: undefined, ssn_last4: see ? k.ssn_last4 : null, files: see ? files.filter(f => f.kyc_id === k.id) : [], document_number_enc: undefined, document_number: see ? k.document_number_enc && decrypt(k.document_number_enc) : '••••', test_ssn_last4: see ? k.test_ssn_last4 : null })), transactions: tx, entries, investments: inv, activity, flags, notes, limits: await limitsFor(u), levelName: (await getSetting('levels'))[levelOf(u)].name });
});
r.post('/customers/:id/status', can('customers.manage'), async (req, res) => {
  const id = uuid(req.params.id), d = parse(z.object({ status: z.enum(['active', 'suspended']), reason: text(5, 300, 'Reason') }), req.body);
  await tx(async c => {
    if (!(await c.query('UPDATE users SET status=$2 WHERE id=$1 AND status<>$2', [id, d.status])).rowCount) throw conflict('Nothing to change.');
    if (d.status === 'suspended') await c.query('DELETE FROM sessions WHERE user_id=$1', [id]);
    await audit(c, actor(req), 'customer.' + (d.status === 'active' ? 'reactivated' : 'suspended'), ['customer', id], { reason: d.reason });
  });
  res.json({ ok: true });
});
const reason = text(5, 300, 'Reason');
r.post('/customers/:id/limits', can('customers.limits'), async (req, res) => {
  const id = uuid(req.params.id), lim = z.number().int().min(0).max(1e13).nullable();
  // Null goes back to the level's limit. A limit that is left out stays as it is.
  const d = parse(z.object({ perTx: lim, daily: lim, sendsPerDay: z.number().int().min(0).max(10_000).nullable().optional(), withdrawTx: lim.optional(), withdrawDaily: lim.optional(), maxBalance: lim.optional(), reason }), req.body);
  await tx(async c => {
    const p = await one(c, 'SELECT limit_overrides FROM customer_profiles WHERE user_id=$1 FOR UPDATE', [id]); if (!p) throw missing('Customer not found.');
    const o = { ...p.limit_overrides }; for (const k of EXTRA_LIMITS) if (d[k] === null) delete o[k]; else if (d[k] !== undefined) o[k] = d[k];
    await c.query('UPDATE customer_profiles SET per_tx_limit_override=$2, daily_limit_override=$3, limit_overrides=$4 WHERE user_id=$1', [id, d.perTx, d.daily, JSON.stringify(o)]);
    await audit(c, actor(req), 'customer.limits_changed', ['customer', id], d);
    await notify(c, id, 'account_changed', { event: 'The limits on your account changed. See them in your profile.' }, '/profile#limits');
  });
  res.json({ ok: true });
});
r.post('/customers/:id/controls', can('customers.limits'), async (req, res) => {
  const id = uuid(req.params.id), d = parse(z.object({ off: z.array(z.enum(Object.keys(ABILITIES) as [Ability, ...Ability[]])).max(5), reason }), req.body);
  await tx(async c => {
    const p = await one(c, 'SELECT restrictions FROM customer_profiles WHERE user_id=$1 FOR UPDATE', [id]); if (!p) throw missing('Customer not found.');
    const off = [...new Set(d.off)], stopped = off.filter(x => !p.restrictions.includes(x)), started = (p.restrictions as Ability[]).filter(x => !off.includes(x));
    if (!stopped.length && !started.length) throw conflict('Nothing to change.');
    await c.query('UPDATE customer_profiles SET restrictions=$2 WHERE user_id=$1', [id, off]);
    await audit(c, actor(req), 'customer.controls_changed', ['customer', id], { turnedOff: stopped, turnedOn: started, reason: d.reason });
    await notify(c, id, 'account_changed', { event: [...stopped.map(x => ABILITIES[x] + ' is now off.'), ...started.map(x => ABILITIES[x] + ' is on again.')].join(' ') }, '/profile#limits');
  });
  res.json({ ok: true });
});
// Each one is recorded with its reason. None of them can move money.
const ACTIONS: Record<string, { sql: string; tell?: string }> = {
  sign_out: { sql: 'DELETE FROM sessions WHERE user_id=$1', tell: 'You were signed out on every device' },
  reset_pin: { sql: 'UPDATE users SET pin_hash=NULL, failed_pins=0, pin_locked_until=NULL WHERE id=$1', tell: 'Your transaction PIN was removed. Create a new one before your next payment' },
  unlock: { sql: 'UPDATE users SET failed_logins=0, locked_until=NULL, failed_pins=0, pin_locked_until=NULL WHERE id=$1' },
  totp_off: { sql: 'UPDATE users SET totp_enabled=false, totp_secret_enc=NULL WHERE id=$1', tell: 'Two-factor sign-in was turned off by our team' },
  hide: { sql: 'UPDATE customer_profiles SET discoverable=false WHERE user_id=$1' },
  show: { sql: 'UPDATE customer_profiles SET discoverable=true WHERE user_id=$1' },
};
r.post('/customers/:id/actions', can('customers.manage'), async (req, res) => {
  const id = uuid(req.params.id), d = parse(z.object({ action: z.enum(['sign_out', 'reset_pin', 'unlock', 'totp_off', 'hide', 'show', 'remove_photo', 'recheck_id']), reason }), req.body);
  if (!await one(pool, 'SELECT 1 FROM users WHERE id=$1', [id])) throw missing('Customer not found.');
  if (d.action === 'remove_photo') await setPhoto(id, null);
  await tx(async c => {
    const a = ACTIONS[d.action];
    if (a) await c.query(a.sql, [id]);
    if (d.action === 'recheck_id') {
      if (!(await c.query(`UPDATE customer_profiles SET kyc_status='rejected' WHERE user_id=$1 AND kyc_status IN ('approved','pending')`, [id])).rowCount) throw conflict('There is no profile review to repeat.');
      await c.query(`UPDATE kyc_records SET status='rejected', reason=$2, reviewed_by=$3, reviewed_at=now() WHERE id=(SELECT id FROM kyc_records WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1)`, [id, d.reason, req.admin.id]);
      await notify(c, id, 'kyc_rejected', { reason: d.reason }, '/profile');
    }
    if (a?.tell) await notify(c, id, 'security', { event: a.tell });
    await audit(c, actor(req), 'customer.' + d.action, ['customer', id], { reason: d.reason });
  });
  res.json({ ok: true });
});
r.patch('/customers/:id', can('customers.manage'), async (req, res) => {
  const id = uuid(req.params.id), d = parse(z.object({ fullName, email: z.string().trim().toLowerCase().email('Enter a valid email address').max(200), phone: phoneRule.nullable(), reason }), req.body);
  if (!req.perms!.has('customers.sensitive')) throw denied(); // the form needs the real details, not the masked ones
  await tx(async c => {
    const u = await one(c, 'SELECT email, phone FROM users WHERE id=$1 FOR UPDATE', [id]); if (!u) throw missing('Customer not found.');
    if (await one(c, 'SELECT 1 FROM users WHERE id<>$1 AND (email=$2 OR phone=$3)', [id, d.email, d.phone])) throw conflict('Another account already uses that email or phone number.', 'exists');
    await c.query(`UPDATE users SET email=$2, phone=$3, email_verified_at=CASE WHEN email=$2 THEN email_verified_at END, phone_verified_at=CASE WHEN phone=$3 THEN phone_verified_at END WHERE id=$1`, [id, d.email, d.phone]);
    await c.query('UPDATE customer_profiles SET first_name=$2, last_name=$3 WHERE user_id=$1', [id, d.fullName.firstName, d.fullName.lastName]);
    await audit(c, actor(req), 'customer.details_changed', ['customer', id], { emailChanged: u.email !== d.email, phoneChanged: u.phone !== d.phone, reason: d.reason });
    await notify(c, id, 'security', { event: 'Your name or contact details were changed by our team' });
  });
  res.json({ ok: true });
});
r.post('/customers/:id/notes', can('customers.manage'), async (req, res) => {
  const id = uuid(req.params.id), d = parse(z.object({ body: text(2, 1000, 'Note') }), req.body);
  if (!await one(pool, 'SELECT 1 FROM users WHERE id=$1', [id])) throw missing('Customer not found.');
  await pool.query('INSERT INTO customer_notes(user_id,admin_id,body) VALUES ($1,$2,$3)', [id, req.admin.id, d.body]);
  await audit(pool, actor(req), 'customer.note_added', ['customer', id]); res.status(201).json({ ok: true });
});
r.get('/customers/:id/files/:file', can('customers.sensitive'), async (req, res) => {
  const id = uuid(req.params.id), f = await one(pool, 'SELECT side, data_enc FROM identity_files WHERE id=$1 AND user_id=$2', [uuid(req.params.file), id]); if (!f) throw missing();
  await audit(pool, actor(req), 'customer.id_viewed', ['customer', id], { side: f.side });
  res.type('image/jpeg').send(Buffer.from(decrypt(f.data_enc), 'base64'));
});
/** The full number, one person at a time. Each look is recorded. */
r.post('/customers/:id/ssn', can('customers.sensitive'), async (req, res) => {
  const id = uuid(req.params.id), k = await one(pool, 'SELECT ssn_enc FROM kyc_records WHERE user_id=$1 AND ssn_enc IS NOT NULL ORDER BY created_at DESC LIMIT 1', [id]); if (!k) throw missing();
  await audit(pool, actor(req), 'customer.ssn_viewed', ['customer', id]);
  res.json({ ssn: decrypt(k.ssn_enc).replace(/\D/g, '').replace(/^(\d{3})(\d\d)(\d{4})$/, '$1-$2-$3') });
});
// ── Asking one customer for something ──
const SECRET = /\b(password|passcode|pin|cvv|cvc|(one[- ]time|verification|security|6[- ]digit) code)s?\b/i;
const REQUEST = `i.id, i.user_id, i.title, i.reason, i.status, i.file_kind, i.created_at, i.answered_at, a.name who, p.first_name||' '||p.last_name AS name, p.photo, p.account_number`;
const REQUEST_FROM = 'info_requests i JOIN customer_profiles p ON p.user_id=i.user_id JOIN admin_users a ON a.id=i.admin_id';
r.post('/customers/:id/requests', can('customers.sensitive'), async (req, res) => {
  const id = uuid(req.params.id), safe = (label: string, min: number, max: number) => text(min, max, label).refine(v => !SECRET.test(v), 'Never ask a customer for a password, PIN or code');
  const d = parse(z.object({ title: safe('What you need', 3, 80), reason: safe('Reason', 5, 1000), replaces: z.string().uuid().optional() }), req.body);
  const n = await tx(async c => {
    await lock(c, 'requests', id);
    if (!await one(c, `SELECT 1 FROM users WHERE id=$1 AND status='active'`, [id])) throw missing('Customer not found, or suspended.');
    if (await one(c, `SELECT 1 FROM info_requests WHERE user_id=$1 AND status='open' AND lower(title)=lower($2)`, [id, d.title])) throw conflict('You already asked for this, and they have not answered yet.');
    if (d.replaces) await c.query(`UPDATE info_requests SET status='done', closed_by=$3, closed_at=now() WHERE id=$1 AND user_id=$2 AND status='answered'`, [d.replaces, id, req.admin.id]);
    const n = await one(c, 'INSERT INTO info_requests(user_id,admin_id,title,reason) VALUES ($1,$2,$3,$4) RETURNING id', [id, req.admin.id, d.title, d.reason]);
    await notify(c, id, 'info_request', { title: d.title, message: d.reason }, '/requests/' + n.id);
    await audit(c, actor(req), 'info.requested', ['customer', id], { request: n.id, title: d.title, reason: d.reason }); return n;
  });
  res.status(201).json(n);
});
r.get('/requests', can('customers.sensitive'), async (req, res) => {
  const w = new Where(); if (req.query.status) w.add('i.status=?', String(req.query.status));
  res.json(await page(req, REQUEST, REQUEST_FROM, w, `(i.status='answered') DESC, i.created_at DESC`));
});
r.get('/requests/:id', can('customers.sensitive'), async (req, res) => {
  const id = uuid(req.params.id), i = await one(pool, `SELECT ${REQUEST}, i.answer_enc FROM ${REQUEST_FROM} WHERE i.id=$1`, [id]); if (!i) throw missing();
  const { answer_enc, ...out } = i; if (i.answered_at) await audit(pool, actor(req), 'info.viewed', ['customer', i.user_id], { request: id });
  res.json({ ...out, answer: answer_enc && decrypt(answer_enc) });
});
r.get('/requests/:id/file', can('customers.sensitive'), async (req, res) => {
  const id = uuid(req.params.id), i = await one(pool, 'SELECT user_id, file_kind, file_enc FROM info_requests WHERE id=$1 AND file_enc IS NOT NULL', [id]); if (!i) throw missing();
  await audit(pool, actor(req), 'info.file_viewed', ['customer', i.user_id], { request: id });
  // A PDF is only ever downloaded, never opened inside the admin.
  if (i.file_kind === 'pdf') res.set('Content-Disposition', 'attachment; filename="answer.pdf"');
  res.type(i.file_kind === 'pdf' ? 'application/pdf' : 'image/jpeg').send(Buffer.from(decrypt(i.file_enc), 'base64'));
});
r.post('/requests/:id/close', can('customers.sensitive'), async (req, res) => {
  const id = uuid(req.params.id), { status } = parse(z.object({ status: z.enum(['done', 'cancelled']) }), req.body);
  await tx(async c => {
    const i = await one(c, `UPDATE info_requests SET status=$2, closed_by=$3, closed_at=now() WHERE id=$1 AND status=$4 RETURNING user_id`, [id, status, req.admin.id, status === 'done' ? 'answered' : 'open']); if (!i) throw conflict('This request has changed. Refresh the page.');
    await c.query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND link=$2 AND read_at IS NULL', [i.user_id, '/requests/' + id]);
    await audit(c, actor(req), 'info.' + status, ['customer', i.user_id], { request: id });
  });
  res.json({ ok: true });
});
/** Everyone who signed up and cannot transact yet, whether or not they have filled in their profile. */
r.get('/kyc', can('kyc.review'), async (req, res) => {
  const s = String(req.query.status || 'waiting'), w = new Where(); if (req.query.id) w.add('u.id=?', uuid(req.query.id)); else { w.add('p.kyc_status = ANY(?)', s === 'waiting' ? ['pending', 'none'] : [s]); w.add('NOT u.is_demo AND u.status=?', 'active'); }
  const list = await page(req, `u.id, u.email, u.phone, u.created_at, u.email_verified_at IS NOT NULL email_ok, p.first_name, p.last_name, p.photo, p.kyc_status, p.date_of_birth, p.address, p.city, p.country, (SELECT k.ssn_last4 IS NOT NULL OR EXISTS (SELECT 1 FROM identity_files f WHERE f.kyc_id=k.id) FROM kyc_records k WHERE k.user_id=u.id ORDER BY k.created_at DESC LIMIT 1) has_id,
    k.ssn_last4 IS NOT NULL has_ssn, k.reason last_reason, k.status last_status, EXISTS (SELECT 1 FROM identity_files f WHERE f.kyc_id=k.id) has_photo,
    (SELECT json_build_object('id',o.user_id,'name',o.first_name||' '||o.last_name) FROM customer_profiles o WHERE o.user_id<>u.id AND o.date_of_birth=p.date_of_birth AND (lower(o.first_name||' '||o.last_name)=lower(p.first_name||' '||p.last_name) OR EXISTS (SELECT 1 FROM kyc_records x WHERE x.user_id=o.user_id AND x.ssn_last4=k.ssn_last4)) LIMIT 1) twin,
    (SELECT count(*)::int FROM fraud_flags g WHERE g.user_id=u.id AND g.status='open') flags,
    (SELECT l.details FROM audit_logs l WHERE l.actor_id=u.id AND l.action='payment.stopped' AND l.created_at>now()-interval '7 days' AND l.details->>'code' NOT IN ('profile_incomplete','awaiting_approval') ORDER BY l.id DESC LIMIT 1) stopped`,
    'users u JOIN customer_profiles p ON p.user_id=u.id LEFT JOIN LATERAL (SELECT * FROM kyc_records r WHERE r.user_id=u.id ORDER BY r.created_at DESC LIMIT 1) k ON true', w, `(p.kyc_status='pending') DESC, u.created_at DESC`), ask = await asks();
  res.json({ ...list, rows: list.rows.map(({ has_ssn, has_photo, email_ok, last_reason, last_status, twin, flags, stopped, ...p }) => ({ ...p, twin, checks: p.kyc_status === 'approved' ? [] : toCheck({ ...p, has_ssn, has_photo, email_ok, last_reason, last_status, twin, flags, stopped }, ask) })) });
});
/** What staff should look at before approving someone. `ask` is what to tell the customer, for things only they can fix. */
function toCheck(p: any, on: Awaited<ReturnType<typeof asks>>): { text: string; ask?: string }[] {
  const lacks = [on.phone && !p.phone && 'phone number', on.address && !p.address && 'address', on.dateOfBirth && !p.date_of_birth && 'date of birth', on.ssn && !p.has_ssn && 'Social Security number', on.idDocument && !p.has_photo && 'photo of their ID'].filter(Boolean) as string[];
  const and = (a: string[]) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);
  return [
    p.kyc_status === 'none' && { text: 'Has not finished their profile', ...(lacks.length ? {} : { ask: 'Open Finish profile and send it to us.' }) },
    lacks.length > 0 && { text: 'Missing: ' + and(lacks), ask: `Add your ${and(lacks).replace('their ID', 'your ID')}.` },
    !p.email_ok && { text: 'Email address not confirmed', ask: 'Confirm your email address in your profile.' },
    p.twin && { text: `May already have an account: ${p.twin.name}` },
    p.flags > 0 && { text: `${p.flags} open fraud ${p.flags === 1 ? 'flag' : 'flags'}` },
    p.last_status === 'rejected' && p.last_reason && { text: 'Declined before: ' + p.last_reason, ...(p.kyc_status === 'rejected' ? { ask: p.last_reason } : {}) },
    p.stopped && { text: `${p.stopped.doing === 'profile' ? 'Could not send their profile' : 'A payment was refused'}: ${p.stopped.message}` },
  ].filter(x => !!x) as { text: string; ask?: string }[];
}
r.post('/kyc/:id/decide', can('kyc.review'), async (req, res) => {
  const d = parse(z.object({ approve: z.boolean(), reason: z.string().trim().max(300).default(''), checked: z.partialRecord(z.enum(['name', 'email', 'phone', 'dateOfBirth', 'address', 'ssn', 'front', 'back', 'photo']), z.boolean()).default({}) }), req.body), id = uuid(req.params.id);
  if (!d.approve && d.reason.length < 5) throw bad('Give the customer a reason.');
  await tx(async c => {
    await lock(c, 'kyc', id);
    const s = d.approve ? 'approved' : 'rejected', p = await one(c, 'SELECT kyc_status FROM customer_profiles WHERE user_id=$1 FOR UPDATE', [id]);
    if (!p) throw missing('Customer not found.');
    if (p.kyc_status === s || (!d.approve && p.kyc_status !== 'pending' && p.kyc_status !== 'none')) throw conflict('This person was already decided.');
    const k = await c.query(`UPDATE kyc_records SET status=$2, reason=$3, reviewed_by=$4, reviewed_at=now(), checked=$5 WHERE user_id=$1 AND status='pending'`, [id, s, d.reason || null, req.admin.id, d.checked]);
    if (!k.rowCount) await c.query(`INSERT INTO kyc_records(user_id,document_type,status,reason,reviewed_by,reviewed_at,checked) VALUES ($1,'Profile details',$2,$3,$4,now(),$5)`, [id, s, d.reason || null, req.admin.id, d.checked]);
    await c.query('UPDATE customer_profiles SET kyc_status=$2 WHERE user_id=$1', [id, s]);
    await notify(c, id, 'kyc_' + s, { reason: d.reason }, d.approve ? '/send' : '/finish-profile');
    await audit(c, actor(req), 'kyc.' + s, ['customer', id], { previous: p.kyc_status, reason: d.reason, checked: d.checked });
  });
  res.json({ ok: true });
});

// ── Treasury: sending funds ──
async function moveTreasury(c: Tx, req: Request, d: { userId: string; direction: 'credit' | 'debit'; amount: number; reason: string }, reference: string, preparedBy: string) {
  const u = await one(c, 'SELECT p.first_name, p.last_name, p.account_number FROM users u JOIN customer_profiles p ON p.user_id=u.id WHERE u.id=$1', [d.userId]);
  if (!u) throw missing('Customer not found.');
  const credit = d.direction === 'credit', w = walletCode(d.userId);
  const t = await insertTx(c, { type: credit ? 'treasury_credit' : 'treasury_debit', kind: 'ADJ', reference, status: 'completed', userId: d.userId, amount: d.amount, admin: preparedBy, description: credit ? 'Funds from the platform' : 'Wallet adjustment', metadata: { note: d.reason } });
  await post(c, t.id, `${credit ? 'Funds sent' : 'Wallet adjustment'}: ${d.reason}`, credit ? [[ACC.treasury, 'D', d.amount], [w, 'C', d.amount]] : [[w, 'D', d.amount], [ACC.treasury, 'C', d.amount]]);
  if (credit) await requireRoom(c, d.userId, 'That would take the customer over the maximum balance set for the account. Raise the maximum first.');
  await notify(c, d.userId, credit ? 'funds_received' : 'funds_removed', { amount: fmt(d.amount), balance: fmt(await balanceOf(c, w)), ref: reference, ...(credit ? {} : { reason: d.reason }) }, '/activity/' + t.id);
  await audit(c, actor(req), credit ? 'treasury.sent' : 'treasury.removed', ['customer', d.userId], { amount: d.amount, reference, reason: d.reason, preparedBy });
  return t;
}
r.get('/treasury', can('treasury.view'), async (_req, res) => res.json({
  balance: await balanceOf(pool, ACC.treasury),
  sent: (await one(pool, `SELECT coalesce(sum(CASE WHEN type='treasury_credit' THEN amount ELSE -amount END),0) n FROM transactions WHERE type IN ('treasury_credit','treasury_debit')`)).n,
  pools: (await one(pool, `SELECT coalesce(sum(balance),0) n FROM ledger_accounts WHERE code LIKE 'pool:%'`)).n,
  approvals: await many(pool, `SELECT q.*, a.name requested_name, b.name decided_name, p.first_name||' '||p.last_name customer FROM approval_requests q JOIN admin_users a ON a.id=q.requested_by LEFT JOIN admin_users b ON b.id=q.decided_by JOIN customer_profiles p ON p.user_id=(q.payload->>'userId')::uuid ORDER BY (q.status='pending') DESC, q.created_at DESC LIMIT 50`),
  recent: await many(pool, `SELECT t.id, t.reference, t.type, t.amount, t.created_at, t.metadata->>'note' note, a.name admin, p.first_name||' '||p.last_name customer FROM transactions t LEFT JOIN admin_users a ON a.id=t.created_by_admin LEFT JOIN customer_profiles p ON p.user_id=t.user_id WHERE t.type IN ('treasury_credit','treasury_debit','pool_funding','opening','treasury_topup') ORDER BY t.created_at DESC LIMIT 50`),
}));
r.post('/treasury/topup', can('treasury.topup'), async (req, res) => {
  await requireDemo(); // after that, money can only come from a payment provider
  const d = parse(z.object({ amount }), req.body), reference = 'CF-TOP-' + sha256(req.admin.id + idemKey(req)).slice(0, 12).toUpperCase();
  const balance = await tx(async c => {
    await lock(c, 'adj', reference);
    const done = await one(c, 'SELECT amount FROM transactions WHERE reference=$1', [reference]);
    if (done && done.amount !== d.amount) throw conflict('That request key was already used.', 'idempotency_mismatch');
    if (!done) {
      const t = await insertTx(c, { type: 'treasury_topup', kind: 'TOP', reference, status: 'completed', amount: d.amount, admin: req.admin.id, description: 'Funds added' });
      await post(c, t.id, 'Funds added to the treasury', [[ACC.cash, 'D', d.amount], [ACC.treasury, 'C', d.amount]]);
      if (await balanceOf(c, ACC.cash) > 1e15) throw conflict('The treasury can hold up to $10 trillion.'); // keeps every total exact
      await audit(c, actor(req), 'treasury.topped_up', ['transaction', t.id], { amount: d.amount, reference });
    }
    return balanceOf(c, ACC.treasury);
  });
  res.status(201).json({ balance, reference });
});
r.post('/treasury/move', can('treasury.send'), async (req, res) => {
  const d = parse(z.object({ userId: z.string().uuid('Choose a customer'), direction: z.enum(['credit', 'debit']), amount, reason: text(5, 300, 'Reason') }), req.body);
  const key = idemKey(req), reference = 'CF-ADJ-' + sha256(req.admin.id + key).slice(0, 12).toUpperCase();
  const out = await tx(async c => {
    await lock(c, 'adj', reference);
    const done = await one(c, `SELECT 'completed' status, amount, user_id FROM transactions WHERE reference=$1 UNION ALL SELECT 'pending', (payload->>'amount')::bigint, (payload->>'userId')::uuid FROM approval_requests WHERE reference=$1 LIMIT 1`, [reference]);
    if (done) { if (done.amount !== d.amount || done.user_id !== d.userId) throw conflict('That request key was already used.', 'idempotency_mismatch'); return { status: done.status, reference }; }
    if (await needsSecond(c, req.admin.id, d.amount, 'treasuryThreshold')) {
      const to = await one(c, `SELECT first_name||' '||last_name name FROM customer_profiles WHERE user_id=$1`, [d.userId]);
      if (!to) throw missing('Customer not found.');
      const q = await one(c, 'INSERT INTO approval_requests(kind,payload,reason,reference,requested_by) VALUES ($1,$2,$3,$4,$5) RETURNING id', ['treasury_' + d.direction, JSON.stringify(d), d.reason, reference, req.admin.id]);
      await audit(c, actor(req), 'treasury.requested', ['approval', q.id], { ...d, reference });
      const ask = `${req.admin.name} wants to ${d.direction === 'credit' ? `send ${fmt(d.amount)} to` : `take back ${fmt(d.amount)} from`} ${to.name}. Reason: ${d.reason}. Open Send funds to approve or reject it.`;
      for (const a of await many(c, `SELECT a.email FROM admin_users a JOIN role_permissions rp ON rp.role_id=a.role_id AND rp.permission_id='treasury.approve' WHERE a.status='active' AND a.id<>$1`, [req.admin.id]))
        await outbox(c, 'email', a.email, `Approval needed: ${fmt(d.amount)}`, ask, { live: true, meta: { link: '/admin/treasury' } });
      return { status: 'pending', reference };
    }
    await moveTreasury(c, req, d, reference, req.admin.id);
    return { status: 'completed', reference };
  });
  res.status(201).json(out);
});
r.post('/treasury/approvals/:id', can('treasury.approve'), async (req, res) => {
  const d = parse(z.object({ approve: z.boolean() }), req.body);
  await tx(async c => {
    const q = await one(c, `SELECT * FROM approval_requests WHERE id=$1 AND status='pending' FOR UPDATE`, [uuid(req.params.id)]);
    if (!q) throw conflict('This request was already decided.');
    if (d.approve && q.requested_by === req.admin.id && await needsSecond(c, req.admin.id, q.payload.amount, 'treasuryThreshold')) throw denied('Someone other than the person who prepared this must decide it.');
    await c.query('UPDATE approval_requests SET status=$2, decided_by=$3, decided_at=now() WHERE id=$1', [q.id, d.approve ? 'approved' : 'rejected', req.admin.id]);
    await audit(c, actor(req), 'treasury.' + (d.approve ? 'approved' : 'rejected'), ['approval', q.id], { reference: q.reference });
    if (d.approve) await moveTreasury(c, req, q.payload, q.reference, q.requested_by);
  });
  res.json({ ok: true });
});

// ── Transactions ──
r.get('/transactions', can('transactions.view'), async (req, res) => {
  const w = new Where(), q = req.query;
  if (q.q) w.add(`(t.reference ILIKE ? OR t.provider_ref ILIKE ? OR p.first_name||' '||p.last_name ILIKE ?)`, like(q.q), like(q.q), like(q.q));
  if (q.type === 'transfer') w.add(`t.type LIKE 'transfer%'`); else if (q.type) w.add('t.type=?', q.type);
  if (q.status) w.add('t.status=?', q.status);
  if (q.external) w.add('t.provider IS NOT NULL');
  dateRange(req, w, 't.created_at');
  res.json(await page(req, `t.*, p.first_name||' '||p.last_name customer`, 'transactions t LEFT JOIN customer_profiles p ON p.user_id=t.user_id', w, 't.created_at DESC'));
});
r.get('/transactions/:id', can('transactions.view'), async (req, res) => {
  const t = await one(pool, `SELECT t.*, p.first_name||' '||p.last_name customer, a.name reconciled_name, b.name admin_name FROM transactions t LEFT JOIN customer_profiles p ON p.user_id=t.user_id LEFT JOIN admin_users a ON a.id=t.reconciled_by LEFT JOIN admin_users b ON b.id=t.created_by_admin WHERE t.id=$1`, [uuid(req.params.id)]);
  if (!t) throw missing('Transaction not found.');
  res.json({ ...t, entries: await many(pool, `SELECT e.id, e.journal_id, j.description, a.code, CASE WHEN a.code LIKE 'wallet:%' THEN 'Customer wallet' ELSE a.name END account, e.side, e.amount, j.created_at FROM ledger_entries e JOIN ledger_journals j ON j.id=e.journal_id JOIN ledger_accounts a ON a.id=e.account_id WHERE j.transaction_id=$1 ORDER BY e.id`, [t.id]),
    events: t.provider_ref ? await many(pool, `SELECT * FROM payment_events WHERE payload->>'providerRef'=$1`, [t.provider_ref]) : [], flags: await many(pool, 'SELECT * FROM fraud_flags WHERE transaction_id=$1', [t.id]) });
});
const BANK_OUT = `t.id, t.reference, t.user_id, t.amount, t.status, t.created_at, t.failure_reason, p.first_name||' '||p.last_name customer, t.metadata->>'accountName' recipient, t.metadata->>'institution' bank, t.metadata->>'expectedBy' due, t.metadata->>'payingName' paying, t.metadata->>'confirmation' confirmation`;
r.get('/bank-transfers', can('transactions.view'), async (req, res) => {
  const s = z.enum(['pending', 'completed', 'failed']).catch('pending').parse(req.query.status);
  res.json(await page(req, BANK_OUT, 'transactions t JOIN customer_profiles p ON p.user_id=t.user_id', new Where().add(`t.provider='sandbox' AND t.metadata->>'expectedBy' IS NOT NULL AND t.status=?`, s), s === 'pending' ? 't.created_at' : 't.completed_at DESC'));
});
r.post('/bank-transfers/:id/start', can('treasury.send'), async (req, res) => {
  const id = uuid(req.params.id); await byHand(id, actor(req), req.admin.name, { start: true });
  res.json(await one(pool, `SELECT ${BANK_OUT}, t.metadata->>'account' account, t.metadata->>'routing' routing FROM transactions t JOIN customer_profiles p ON p.user_id=t.user_id WHERE t.id=$1`, [id]));
});
r.post('/bank-transfers/:id/paid', can('treasury.send'), async (req, res) => { const d = parse(z.object({ confirmation: text(4, 60, 'Confirmation number') }), req.body); await byHand(uuid(req.params.id), actor(req), req.admin.name, d); res.json({ ok: true }); });
r.post('/bank-transfers/:id/return', can('treasury.send'), async (req, res) => { const d = parse(z.object({ reason: text(5, 200, 'Reason') }), req.body); await byHand(uuid(req.params.id), actor(req), req.admin.name, { returned: d.reason.replace(/\.$/, '') }); res.json({ ok: true }); });
r.post('/transactions/:id/reconcile', can('transactions.reconcile'), async (req, res) => {
  const t = await one(pool, `SELECT t.*, (SELECT payload FROM payment_events e WHERE e.payload->>'providerRef'=t.provider_ref LIMIT 1) ev FROM transactions t WHERE id=$1`, [uuid(req.params.id)]);
  if (!t?.provider) throw conflict('Only external payments are reconciled.');
  if (t.reconciled_at) throw conflict('Already reconciled.');
  if (t.status === 'pending' || !t.ev) throw conflict('There is no provider record to compare with yet.');
  if (t.ev.amount !== t.amount) throw conflict('The provider amount does not match. Investigate before signing off.');
  await pool.query('UPDATE transactions SET reconciled_at=now(), reconciled_by=$2 WHERE id=$1', [t.id, req.admin.id]);
  await audit(pool, actor(req), 'transaction.reconciled', ['transaction', t.id], { reference: t.reference }); res.json({ ok: true });
});
r.get('/fraud', can('fraud.review', 'transactions.view'), async (req, res) => res.json(await page(req, `f.*, p.first_name||' '||p.last_name customer, t.reference, t.amount`, 'fraud_flags f JOIN customer_profiles p ON p.user_id=f.user_id LEFT JOIN transactions t ON t.id=f.transaction_id', new Where().add('f.status=?', req.query.status || 'open'), 'f.id DESC')));
r.post('/fraud/:id', can('fraud.review'), async (req, res) => {
  const d = parse(z.object({ status: z.enum(['cleared', 'confirmed']), note: text(5, 300, 'Note') }), req.body);
  if (!(await pool.query(`UPDATE fraud_flags SET status=$2, review_note=$3, reviewed_by=$4 WHERE id=$1 AND status='open'`, [Number(req.params.id) || 0, d.status, d.note, req.admin.id])).rowCount) throw conflict('Already reviewed.');
  await audit(pool, actor(req), 'fraud.' + d.status, ['fraud_flag', String(req.params.id)], { note: d.note }); res.json({ ok: true });
});

// ── Products ──
const day = z.string().refine(isDate, 'Enter a valid date').nullable();
const productShape = z.object({
  categoryId: z.string().uuid('Choose a category'), name: text(3, 100, 'Name'), description: text(10, 3000, 'Description'), imageId: z.string().uuid().nullable(),
  productType: z.enum(['fixed_term', 'monthly_plan', 'short_term', 'long_term', 'project', 'other']),
  minAmount: amount, maxAmount: amount, capacity: amount, method: z.enum(['fixed', 'percentage', 'simple', 'compound']),
  rateBps: z.number().int().min(0).max(100000), fixedReturn: z.number().int().min(0).max(1e13), durationValue: z.number().int().min(1).max(3650), durationUnit: z.enum(['days', 'months']),
  frequency: z.enum(['monthly', 'quarterly', 'annual', 'maturity']), startDate: day, maturityDate: day,
  earlyExitAllowed: z.boolean(), earlyExitMinDays: z.number().int().min(0).max(3650), earlyExitFeeBps: z.number().int().min(0).max(9900),
  risk: z.enum(['low', 'moderate', 'high']), terms: text(20, 10000, 'Terms'), requiresApproval: z.boolean(), autoPayout: z.boolean(),
}).superRefine((d, x) => {
  const err = (path: string, message: string) => x.addIssue({ code: 'custom', path: [path], message });
  if (d.maxAmount < d.minAmount) err('maxAmount', 'The maximum must be at least the minimum');
  if (d.capacity < d.minAmount) err('capacity', 'Capacity must be at least the minimum amount');
  if (d.method === 'fixed' ? !d.fixedReturn : !d.rateBps) err(d.method === 'fixed' ? 'fixedReturn' : 'rateBps', 'Enter the return');
  if (d.method === 'compound' && d.frequency !== 'maturity') err('frequency', 'Compound products pay at maturity');
  if (d.durationUnit === 'months' && d.durationValue > 600) err('durationValue', 'Use 600 months or fewer');
  if (d.startDate && d.maturityDate && d.maturityDate <= d.startDate) err('maturityDate', 'Maturity must be after the start date');
});
type P = z.infer<typeof productShape>;
const cols = (d: P): Record<string, unknown> => ({ category_id: d.categoryId, name: d.name, description: d.description, image_id: d.imageId, product_type: d.productType, min_amount: d.minAmount, max_amount: d.maxAmount, capacity: d.capacity, method: d.method, rate_bps: d.method === 'fixed' ? 0 : d.rateBps, fixed_return: d.method === 'fixed' ? d.fixedReturn : 0,
  duration_value: d.durationValue, duration_unit: d.durationUnit, frequency: d.frequency, start_date: d.startDate, maturity_date: d.maturityDate, early_exit_allowed: d.earlyExitAllowed, early_exit_min_days: d.earlyExitMinDays, early_exit_fee_bps: d.earlyExitFeeBps, risk: d.risk, terms: d.terms, requires_approval: d.requiresApproval, auto_payout: d.autoPayout });
/** Saves into the open draft version, creating one when the latest version is already published. */
export async function saveProduct(c: Tx, d: P, adminId: string | null, productId?: string) {
  const v = cols(d), k = Object.keys(v);
  if (!productId) {
    productId = (await one(c, 'INSERT INTO investment_products(created_by) VALUES ($1) RETURNING id', [adminId])).id as string;
    await c.query(`INSERT INTO ledger_accounts(code,name,type,normal_side,product_id) VALUES ($1,'Returns funding pool','equity','C',$2)`, [poolCode(productId), productId]);
  }
  const p = await one(c, 'SELECT * FROM investment_products WHERE id=$1 FOR UPDATE', [productId]);
  if (!p) throw missing('Product not found.');
  if (p.status === 'archived') throw conflict('Archived products cannot be edited.');
  const last = await one(c, 'SELECT * FROM investment_product_versions WHERE product_id=$1 ORDER BY version DESC LIMIT 1', [productId]);
  let id: string;
  if (last && !last.published_at) { id = last.id; await c.query(`UPDATE investment_product_versions SET ${k.map((x, i) => `${x}=$${i + 2}`).join(', ')} WHERE id=$1`, [id, ...Object.values(v)]); }
  else id = (await one(c, `INSERT INTO investment_product_versions(product_id,version,created_by,${k.join(',')}) VALUES ($1,$2,$3,${k.map((_, i) => '$' + (i + 4)).join(',')}) RETURNING id`, [productId, (last?.version ?? 0) + 1, adminId, ...Object.values(v)])).id;
  if (!p.current_version_id || p.status === 'draft') await c.query('UPDATE investment_products SET current_version_id=$2 WHERE id=$1', [productId, id]);
  return { productId, versionId: id };
}
export async function publishProduct(c: Tx, productId: string, announce = true) {
  const p = await one(c, 'SELECT * FROM investment_products WHERE id=$1 FOR UPDATE', [productId]);
  if (!p) throw missing('Product not found.');
  if (p.status === 'archived') throw conflict('Archived products cannot be published.');
  const v = await one(c, 'SELECT * FROM investment_product_versions WHERE product_id=$1 ORDER BY version DESC LIMIT 1', [productId]);
  if (v.maturity_date && v.maturity_date <= await businessDate(c)) throw conflict('The maturity date has already passed.');
  if (!v.published_at) await c.query('UPDATE investment_product_versions SET published_at=now() WHERE id=$1', [v.id]);
  await c.query(`UPDATE investment_products SET status='published', current_version_id=$2 WHERE id=$1`, [productId, v.id]);
  if (announce && p.status === 'draft') for (const u of await many(c, `SELECT id FROM users WHERE status='active'`)) await notify(c, u.id, 'opportunity', { product: v.name }, '/invest/' + productId);
  return v;
}
r.get('/categories', can('products.view'), async (_q, res) => res.json({ rows: await many(pool, 'SELECT * FROM investment_categories ORDER BY archived, name') }));
r.post('/categories', can('products.manage'), async (req, res) => {
  const d = parse(z.object({ name: text(2, 60, 'Name'), description: z.string().trim().max(300).default('') }), req.body);
  const x = await one(pool, 'INSERT INTO investment_categories(name,description) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING *', [d.name, d.description]);
  if (!x) throw conflict('A category with that name exists.');
  await audit(pool, actor(req), 'category.created', ['category', x.id], d); res.status(201).json(x);
});
r.patch('/categories/:id', can('products.manage'), async (req, res) => {
  const d = parse(z.object({ name: text(2, 60, 'Name'), description: z.string().trim().max(300), archived: z.boolean() }), req.body), id = uuid(req.params.id);
  await pool.query('UPDATE investment_categories SET name=$2, description=$3, archived=$4 WHERE id=$1', [id, d.name, d.description, d.archived]).catch(e => { throw e.code === '23505' ? conflict('A category with that name exists.') : e; });
  await audit(pool, actor(req), 'category.updated', ['category', id], d); res.json({ ok: true });
});
r.get('/products', can('products.view'), async (req, res) => {
  const w = new Where(); if (req.query.status) w.add('p.status=?', req.query.status);
  res.json({ rows: await many(pool, `SELECT ${PRODUCT}, ${TAKEN} taken, (SELECT count(*) FROM investments i WHERE i.product_id=p.id) investors, a.balance pool, EXISTS(SELECT 1 FROM investment_product_versions d WHERE d.product_id=p.id AND d.published_at IS NULL) has_draft
    FROM investment_products p JOIN investment_product_versions v ON v.id=p.current_version_id JOIN investment_categories c ON c.id=v.category_id JOIN ledger_accounts a ON a.product_id=p.id ${w.sql} ORDER BY p.created_at DESC`, w.params) });
});
r.get('/products/:id', can('products.view'), async (req, res) => {
  const p = await one(pool, `SELECT p.*, ${TAKEN} taken FROM investment_products p WHERE id=$1`, [uuid(req.params.id)]);
  if (!p) throw missing('Product not found.');
  res.json({ ...p, versions: await many(pool, `SELECT v.*, c.name category, (SELECT count(*) FROM investments i WHERE i.version_id=v.id) contracts FROM investment_product_versions v JOIN investment_categories c ON c.id=v.category_id WHERE product_id=$1 ORDER BY version DESC`, [p.id]) });
});
r.post('/products/preview', can('products.view'), async (req, res) => {
  const d = parse(z.object({ principal: amount, method: z.enum(['fixed', 'percentage', 'simple', 'compound']), rateBps: z.number().int().min(0).max(100000), fixedReturn: z.number().int().min(0), durationValue: z.number().int().min(1).max(3650), durationUnit: z.enum(['days', 'months']), frequency: z.enum(['monthly', 'quarterly', 'annual', 'maturity']), startDate: day, maturityDate: day }), req.body);
  if (d.durationUnit === 'months' && d.durationValue > 600) throw bad('Use 600 months or fewer.');
  const today = await businessDate();
  if (d.maturityDate && d.maturityDate <= (d.startDate && d.startDate > today ? d.startDate : today)) throw bad('Maturity must be after the start date.');
  res.json({ principal: d.principal, ...buildSchedule(d.principal, { method: d.method, rate_bps: d.rateBps, fixed_return: d.fixedReturn, duration_value: d.durationValue, duration_unit: d.durationUnit, frequency: d.frequency, start_date: d.startDate, maturity_date: d.maturityDate }, today) });
});
r.post('/products', can('products.manage'), async (req, res) => {
  const d = parse(productShape, req.body);
  const x = await tx(async c => { const x = await saveProduct(c, d, req.admin.id); await audit(c, actor(req), 'product.created', ['product', x.productId], { name: d.name }); return x; });
  res.status(201).json(x);
});
r.put('/products/:id', can('products.manage'), async (req, res) => {
  const d = parse(productShape, req.body), id = uuid(req.params.id);
  res.json(await tx(async c => { const x = await saveProduct(c, d, req.admin.id, id); await audit(c, actor(req), 'product.draft_saved', ['product', id], d); return x; }));
});
r.post('/products/:id/status', can('products.publish'), async (req, res) => {
  const { action } = parse(z.object({ action: z.enum(['publish', 'pause', 'unpublish', 'archive']) }), req.body), id = uuid(req.params.id);
  await tx(async c => {
    if (action === 'publish') await publishProduct(c, id);
    else {
      const from = { pause: ['published'], unpublish: ['published', 'paused'], archive: ['draft', 'unpublished'] }[action];
      const to = { pause: 'paused', unpublish: 'unpublished', archive: 'archived' }[action];
      if (!(await c.query('UPDATE investment_products SET status=$2 WHERE id=$1 AND status=ANY($3)', [id, to, from])).rowCount) throw conflict(`Only ${from.join(' or ')} products can do that.`);
    }
    await audit(c, actor(req), 'product.' + action, ['product', id]);
  });
  res.json({ ok: true });
});
r.delete('/products/:id', can('products.manage'), async (req, res) => {
  const id = uuid(req.params.id);
  await tx(async c => {
    const p = await one(c, `SELECT p.*, EXISTS(SELECT 1 FROM investment_product_versions WHERE product_id=p.id AND published_at IS NOT NULL) live, a.id aid, EXISTS(SELECT 1 FROM ledger_entries e WHERE e.account_id=a.id) used FROM investment_products p JOIN ledger_accounts a ON a.product_id=p.id WHERE p.id=$1 FOR UPDATE OF p`, [id]);
    if (!p) throw missing('Product not found.');
    if (p.status !== 'draft' || p.live || p.used) throw conflict('Only unused drafts can be deleted. Archive this product instead.');
    await c.query('DELETE FROM ledger_accounts WHERE id=$1', [p.aid]);
    await c.query('UPDATE investment_products SET current_version_id=NULL WHERE id=$1', [id]);
    await c.query('DELETE FROM investment_products WHERE id=$1', [id]);
    await audit(c, actor(req), 'product.deleted', ['product', id]);
  });
  res.json({ ok: true });
});
r.post('/media', can('products.manage', 'settings.manage'), async (req, res) => {
  const d = parse(z.object({ data: z.string().max(3_000_000, 'Use an image under 2 MB') }), req.body), b = Buffer.from(d.data, 'base64');
  const mime = b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
  if (!mime) throw bad('Upload a PNG, JPEG or WebP image.');
  if (b.length > 2_000_000) throw bad('Use an image under 2 MB.');
  const m = await one(pool, 'INSERT INTO media(mime,data,created_by) VALUES ($1,$2,$3) RETURNING id', [mime, b, req.admin.id]);
  await audit(pool, actor(req), 'media.uploaded', ['media', m.id]); res.status(201).json(m);
});

// ── Investments ──
r.get('/investments', can('investments.view'), async (req, res) => {
  const w = new Where(), q = req.query;
  if (q.q) w.add(`(i.reference ILIKE ? OR p.first_name||' '||p.last_name ILIKE ? OR p.account_number ILIKE ?)`, like(q.q), like(q.q), like(q.q));
  if (q.status) w.add('i.status=?', q.status);
  if (q.product) w.add('i.product_id=?', uuid(q.product));
  res.json(await page(req, `${INVESTMENT}, p.first_name||' '||p.last_name customer`, INVESTMENT_FROM + ' JOIN customer_profiles p ON p.user_id=i.user_id', w, 'i.created_at DESC'));
});
const nameOf = async (id: string) => (await one(pool, `SELECT first_name||' '||last_name n FROM customer_profiles WHERE user_id=$1`, [id])).n;
r.get('/investments/:id', can('investments.view'), async (req, res) => {
  const i = await investmentDetail(pool, uuid(req.params.id));
  res.json({ ...i, customer: await nameOf(i.user_id), accruals: await many(pool, 'SELECT as_of, amount FROM accrued_returns WHERE investment_id=$1 ORDER BY as_of DESC LIMIT 60', [i.id]),
    audit: await many(pool, `SELECT l.*, a.name who FROM audit_logs l LEFT JOIN admin_users a ON a.id=l.actor_id WHERE entity_type='investment' AND entity_id=$1 ORDER BY l.id DESC`, [i.id]) });
});
r.get('/investments/:id/statement.pdf', can('returns.view'), async (req, res) => { const i = await investmentDetail(pool, uuid(req.params.id)); statementPdf(res, i, await nameOf(i.user_id)); });
r.post('/investments/:id/decide', can('investments.approve'), async (req, res) => {
  const d = parse(z.object({ approve: z.boolean(), reason: z.string().trim().max(300).default('') }), req.body), id = uuid(req.params.id);
  if (!d.approve && d.reason.length < 5) throw bad('Give the customer a reason.');
  await tx(async c => {
    await lock(c, 'investment', id);
    const i = await investmentDetail(c, id);
    if (i.status !== 'pending_approval') throw conflict('This application was already decided.');
    if (d.approve) {
      const today = await businessDate(c);
      if (i.maturity_date === undefined) throw missing();
      const v = await one(c, 'SELECT * FROM investment_product_versions WHERE id=$1', [i.version_id]);
      if (v.maturity_date && v.maturity_date <= today) throw conflict('The product has already matured. Reject the application to refund it.');
      await post(c, null, `Application approved ${i.reference}`, [[ACC.held, 'D', i.principal], [ACC.principal, 'C', i.principal]]);
      await activate(c, i, v, today);
    } else {
      const t = await insertTx(c, { type: 'investment_refund', kind: 'RFD', status: 'completed', userId: i.user_id, amount: i.principal, admin: req.admin.id, description: 'Investment refund', metadata: { product: i.product, investmentId: id, note: d.reason } });
      await post(c, t.id, `Application rejected ${i.reference}`, [[ACC.held, 'D', i.principal], [walletCode(i.user_id), 'C', i.principal]]);
      await c.query(`UPDATE investments SET status='rejected', status_note=$2, closed_at=now() WHERE id=$1`, [id, d.reason]);
      await notify(c, i.user_id, 'investment_rejected', { amount: fmt(i.principal), product: i.product, reason: d.reason }, '/portfolio/' + id);
    }
    await audit(c, actor(req), 'investment.' + (d.approve ? 'approved' : 'rejected'), ['investment', id], { reason: d.reason });
  });
  res.json({ ok: true });
});

// ── Returns ──
r.get('/payouts', can('returns.view'), async (req, res) => {
  const w = new Where(), q = req.query, today = await businessDate();
  if (q.status === 'overdue') w.add(`y.status<>'paid' AND y.due_date<?`, today); else if (q.status) w.add('y.status=?', q.status);
  if (q.q) w.add(`(y.reference ILIKE ? OR p.first_name||' '||p.last_name ILIKE ?)`, like(q.q), like(q.q));
  const out = await page(req, `y.*, i.reference investment, v.name product, p.first_name||' '||p.last_name customer, a.name approved_name, b.name released_name, t.reference tx_reference`,
    'payouts y JOIN investments i ON i.id=y.investment_id JOIN investment_product_versions v ON v.id=i.version_id JOIN customer_profiles p ON p.user_id=y.user_id LEFT JOIN admin_users a ON a.id=y.approved_by LEFT JOIN admin_users b ON b.id=y.released_by LEFT JOIN transactions t ON t.id=y.transaction_id', w, 'y.due_date DESC, y.created_at DESC');
  res.json({ ...out, today });
});
r.get('/returns/summary', can('returns.view'), async (_req, res) => {
  const today = await businessDate();
  res.json({ today, ...(await one(pool, `SELECT coalesce(sum(accrued_return-paid_return) FILTER (WHERE status IN ('active','matured')),0) accrued, coalesce(sum(paid_return),0) realised FROM investments`)),
    ...(await one(pool, `SELECT coalesce(sum(return_amount+principal_amount) FILTER (WHERE status<>'paid'),0) due, count(*) FILTER (WHERE status<>'paid') due_count, count(*) FILTER (WHERE status<>'paid' AND due_date<$1) overdue, count(*) FILTER (WHERE status='failed') failed FROM payouts`, [today])),
    pools: await many(pool, `SELECT p.id, v.name, a.balance pool, p.status, coalesce((SELECT sum(accrued_return-paid_return) FROM investments i WHERE i.product_id=p.id AND i.status IN ('active','matured')),0) owed, coalesce((SELECT sum(projected_return-paid_return) FROM investments i WHERE i.product_id=p.id AND i.status IN ('active','matured')),0) projected
      FROM investment_products p JOIN investment_product_versions v ON v.id=p.current_version_id JOIN ledger_accounts a ON a.product_id=p.id WHERE p.status<>'draft' ORDER BY v.name`) });
});
r.get('/returns/calendar', can('returns.view'), async (req, res) => {
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(req.query.month)) ? String(req.query.month) : (await businessDate()).slice(0, 7);
  res.json({ month: m, rows: await many(pool, `SELECT s.due_date, s.return_amount, s.principal_amount, s.status, i.id investment_id, v.name product, p.first_name||' '||p.last_name customer FROM investment_schedules s JOIN investments i ON i.id=s.investment_id JOIN investment_product_versions v ON v.id=i.version_id JOIN customer_profiles p ON p.user_id=i.user_id
    WHERE s.due_date>=$1::date AND s.due_date<$1::date+interval '1 month' AND s.status<>'cancelled' ORDER BY s.due_date`, [m + '-01']) });
});
r.post('/returns/run', can('returns.calculate'), async (req, res) => res.json(await runReturns(actor(req))));
r.post('/returns/fund', can('returns.fund'), async (req, res) => {
  const d = parse(z.object({ productId: z.string().uuid(), amount, evidence: text(10, 500, 'Evidence of the return') }), req.body);
  const reference = 'CF-FND-' + sha256(req.admin.id + idemKey(req)).slice(0, 12).toUpperCase();
  await tx(async c => {
    await lock(c, 'adj', reference);
    if (await one(c, 'SELECT 1 FROM transactions WHERE reference=$1', [reference])) return;
    const t = await insertTx(c, { type: 'pool_funding', kind: 'FND', reference, status: 'completed', amount: d.amount, admin: req.admin.id, description: 'Returns funding', metadata: { productId: d.productId, note: d.evidence } });
    await post(c, t.id, 'Returns funded: ' + d.evidence, [[ACC.treasury, 'D', d.amount], [poolCode(d.productId), 'C', d.amount]]);
    await audit(c, actor(req), 'returns.funded', ['product', d.productId], { amount: d.amount, reference, evidence: d.evidence });
  });
  res.status(201).json({ reference });
});
r.post('/payouts/:id/approve', can('payouts.approve'), async (req, res) => { await approvePayout(uuid(req.params.id), actor(req)); res.json({ ok: true }); });
r.post('/payouts/:id/release', can('payouts.release'), async (req, res) => res.json(await releasePayout(uuid(req.params.id), actor(req))));
r.post('/payouts/:id/reconcile', can('payouts.release'), async (req, res) => {
  const id = uuid(req.params.id);
  // Signing off requires the ledger to show exactly what the payout says.
  const p = await one(pool, `SELECT y.*, (SELECT coalesce(sum(e.amount),0) FROM ledger_journals j JOIN ledger_entries e ON e.journal_id=j.id JOIN ledger_accounts a ON a.id=e.account_id WHERE j.transaction_id=y.transaction_id AND a.code='wallet:'||y.user_id AND e.side='C') credited FROM payouts y WHERE id=$1`, [id]);
  if (p?.status !== 'paid' || p.reconciled_at) throw conflict('Only paid, unreconciled payouts can be reconciled.');
  if (p.credited !== p.return_amount + p.principal_amount) throw conflict('The ledger does not match this payout.');
  await pool.query('UPDATE payouts SET reconciled_at=now(), reconciled_by=$2 WHERE id=$1', [id, req.admin.id]);
  await audit(pool, actor(req), 'payout.reconciled', ['payout', id], { reference: p.reference }); res.json({ ok: true });
});

// ── Reports ──
r.get('/reports', can('reports.view'), (_q, res) => { res.json({ rows: Object.entries(REPORTS).map(([id, d]) => ({ id, title: d.title })) }); });
const csvCell = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) && !/^-?\$?[\d,.]+$/.test(v) ? "'" + v : v; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
r.get('/reports/:id', can('reports.view'), async (req, res) => {
  const id = String(req.params.id); if (!Object.hasOwn(REPORTS, id)) throw missing('Report not found.');
  const now = new Date().toISOString().slice(0, 10), from = isDate(req.query.from) ? req.query.from : now.slice(0, 8) + '01', to = isDate(req.query.to) ? req.query.to : now;
  const rep = await runReport(id, from, to), f = req.query.format;
  if (!f) return void res.json({ ...rep, from, to, rows: rep.rows.slice(0, 500), count: rep.rows.length });
  if (!req.perms!.has('reports.export')) throw denied();
  await audit(pool, actor(req), 'report.exported', ['report', id], { from, to, format: f });
  const file = `${id}-${rep.dated ? from + '-to-' + to : now}`;
  if (f === 'pdf') return reportPdf(res, file + '.pdf', rep.title, (rep.dated ? `${from} to ${to}. ` : `As of ${now}. `) + rep.note, rep.cols, rep.rows, rep.total ? [[`Total ${rep.total.label.toLowerCase()}`, fmt(rep.total.value)]] : []);
  const lines = [[rep.title], rep.cols.map(c => c[1]), ...rep.rows.map(x => rep.cols.map(c => c[2] === 'money' ? (x[c[0]] == null ? '' : (Number(x[c[0]]) / 100).toFixed(2)) : cell(x[c[0]], c[2])))];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="${file}.csv"`);
  res.send('\ufeff' + lines.map(l => l.map(csvCell).join(',')).join('\r\n'));
});

// ── Settings, administrators, audit ──
r.get('/settings', can('settings.view'), async (_q, res) => res.json({ settings: await allSettings(), templates: await templates(pool) }));
r.put('/settings/:key', can('settings.manage'), async (req, res) => {
  const key = String(req.params.key) as Key;
  if (!Object.hasOwn(settingsSchema, key) || key === 'clock' || key === 'access') throw missing('Unknown setting.');
  const v = parse(settingsSchema[key], req.body), before = await getSetting(key);
  await tx(async c => { await putSetting(c, key, v, req.admin.id); await audit(c, actor(req), 'settings.changed', ['setting', key], { before, after: v }); });
  res.json({ ok: true });
});
r.put('/templates/:kind', can('settings.manage'), async (req, res) => {
  const kind = String(req.params.kind); if (!Object.hasOwn(templateDefaults, kind)) throw missing();
  const d = parse(z.object({ title: text(2, 120, 'Title'), body: text(2, 600, 'Message'), email: z.boolean(), sms: z.boolean() }), req.body);
  await pool.query('INSERT INTO notification_templates(kind,title,body,email,sms) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (kind) DO UPDATE SET title=$2,body=$3,email=$4,sms=$5', [kind, d.title, d.body, d.email, d.sms]);
  await audit(pool, actor(req), 'template.changed', ['template', kind], d); res.json({ ok: true });
});
r.get('/access', can('settings.view'), async (req, res) => { const { code, ...on } = await getSetting('access'); res.json({ on, code: req.perms!.has('customers.manage') ? code : null }); });
r.post('/access', can('settings.manage', 'access.change'), async (req, res) => {
  const d = parse(z.object({ key: z.enum([...SWITCHES, 'everything']), on: z.boolean() }), req.body);
  if (!req.perms!.has(d.key === 'demo' ? 'access.change' : 'settings.manage')) throw denied();
  await tx(async c => { await lock(c, 'setting', 'access'); const a = await getSetting('access', c); await putSetting(c, 'access', { ...a, code: a.code || refCode(8), ...Object.fromEntries((d.key === 'everything' ? ASKED : [d.key]).map(k => [k, d.on])) }, req.admin.id); await audit(c, actor(req), d.on ? 'switch.turned_on' : 'switch.turned_off', ['setting', 'access'], { switch: d.key }); });
  res.json({ ok: true });
});
/** The old code and every link that holds it stop working. Accounts already opened stay. */
r.post('/access/code', can('customers.manage'), async (req, res) => {
  const code = refCode(8);
  await tx(async c => { await lock(c, 'setting', 'access'); await putSetting(c, 'access', { ...await getSetting('access', c), code }, req.admin.id); await audit(c, actor(req), 'access.code_changed', ['setting', 'access']); });
  res.json({ code });
});
r.get('/support', can('support.answer'), async (req, res) => {
  const w = new Where().add('s.status=?', req.query.status === 'done' ? 'done' : 'open');
  res.json(await page(req, 's.*, u.email, u.phone, p.first_name, p.last_name, p.photo, a.name handler', 'support_messages s JOIN users u ON u.id=s.user_id JOIN customer_profiles p ON p.user_id=u.id LEFT JOIN admin_users a ON a.id=s.handled_by', w, 's.created_at DESC'));
});
// ── Pop-up messages to customers ──
const OPENS = ['/send', '/add', '/withdraw', '/invest', '/finish-profile', '/profile#limits', '/support'] as const;
const everybody = `u.status='active' AND NOT u.is_demo`;
/** One person also gets an email. Everybody gets the pop-up and phone notification only, so a free email allowance is not used up at once. */
r.post('/messages', can('support.answer', 'customers.manage'), async (req, res) => {
  const d = parse(z.object({ to: z.union([z.literal('all'), z.string().uuid('Choose a customer')]), title: text(3, 80, 'Title'), message: text(3, 1000, 'Message'), link: z.enum(OPENS).nullable().default(null) }), req.body);
  if (d.to === 'all' && !req.perms!.has('settings.manage')) throw denied('Your role can write to one person at a time.');
  const key = sha256(req.admin.id + idemKey(req));
  const people = await tx(async c => {
    await lock(c, 'message', key);
    const done = await one(c, `SELECT details->>'people' n FROM audit_logs WHERE action='message.sent' AND details->>'key'=$1`, [key]); if (done) return Number(done.n);
    let n = 1, name = 'Everybody';
    if (d.to === 'all') n = (await c.query(`INSERT INTO notifications(user_id,kind,title,body,link,meta,push_pending) SELECT u.id,'admin_message',$1,$2,$3,'{}', EXISTS (SELECT 1 FROM push_subscriptions s WHERE s.user_id=u.id) FROM users u WHERE ${everybody}`, [d.title, d.message, d.link])).rowCount ?? 0;
    else {
      const p = await one(c, `SELECT first_name||' '||last_name name FROM customer_profiles WHERE user_id=$1`, [d.to]); if (!p) throw missing('Customer not found.');
      name = p.name; await notify(c, d.to, 'admin_message', { title: d.title, message: d.message }, d.link ?? undefined);
    }
    await audit(c, actor(req), 'message.sent', d.to === 'all' ? undefined : ['customer', d.to], { key, to: name, customerId: d.to === 'all' ? null : d.to, people: n, title: d.title, message: d.message });
    return n;
  });
  res.status(201).json({ people });
});
/** Who was stopped from paying lately and why, and what was already sent. */
r.get('/messages', can('support.answer', 'customers.manage'), async (_req, res) => {
  const [stuck, sent, all] = await Promise.all([
    many(pool, `SELECT l.id, l.created_at, l.details, l.actor_id user_id, p.first_name, p.last_name, p.photo, EXISTS (SELECT 1 FROM audit_logs m WHERE m.action='message.sent' AND m.details->>'customerId'=l.actor_id::text AND m.id>l.id) helped
      FROM (SELECT DISTINCT ON (actor_id) * FROM audit_logs WHERE action='payment.stopped' AND created_at>now()-interval '7 days' ORDER BY actor_id, id DESC) l JOIN customer_profiles p ON p.user_id=l.actor_id ORDER BY l.id DESC LIMIT 30`),
    many(pool, `SELECT l.id, l.created_at, l.details, a.name who FROM audit_logs l JOIN admin_users a ON a.id=l.actor_id WHERE l.action='message.sent' ORDER BY l.id DESC LIMIT 20`),
    one(pool, `SELECT count(*)::int n FROM users u WHERE ${everybody}`)]);
  res.json({ stuck, sent, everybody: all.n });
});
/** An answer reaches the customer in the app and by email. Without one, the message is only marked as done. */
r.post('/support/:id/answer', can('support.answer'), async (req, res) => {
  const id = uuid(req.params.id), { message } = parse(z.object({ message: z.string().trim().max(2000).default('') }), req.body);
  await tx(async c => {
    const m = await one(c, `UPDATE support_messages SET status='done', reply=$2, handled_by=$3, handled_at=now() WHERE id=$1 AND status='open' RETURNING user_id`, [id, message || null, req.admin.id]);
    if (!m) throw conflict('Someone already answered this.');
    if (message) await notify(c, m.user_id, 'support_reply', { message }, '/support');
    await audit(c, actor(req), message ? 'support.answered' : 'support.closed', ['support', id]);
  });
  res.json({ ok: true });
});
r.post('/business-date', can('settings.manage'), async (req, res) => {
  await requireDemo();
  const d = parse(z.object({ days: z.number().int().min(1).max(400) }), req.body);
  await tx(async c => { await lock(c, 'setting', 'clock'); const s = await getSetting('clock', c); await putSetting(c, 'clock', { offsetDays: s.offsetDays + d.days }, req.admin.id); await audit(c, actor(req), 'business_date.advanced', undefined, d); });
  res.json(await runReturns(actor(req)));
});
r.get('/admins', can('admins.manage'), async (_q, res) => res.json({ rows: await many(pool, 'SELECT a.id, a.name, a.email, a.status, a.role_id, r.name role, a.totp_enabled, a.created_at FROM admin_users a JOIN roles r ON r.id=a.role_id ORDER BY a.created_at'),
  roles: await many(pool, `SELECT r.*, array(SELECT p.description FROM role_permissions x JOIN permissions p ON p.id=x.permission_id WHERE x.role_id=r.id ORDER BY p.id) permissions FROM roles r ORDER BY r.name`) }));
/** Only a Super Administrator decides who holds the two top roles, so a sub administrator cannot promote anyone, themselves included. */
const TOP = ['super_admin', 'sub_super_admin'];
const guardTop = (req: Request, ...roles: string[]) => { if (req.admin.role_id !== 'super_admin' && roles.some(x => TOP.includes(x))) throw denied('Only a Super Administrator can add or change Super and Sub Super Administrators.'); };
r.post('/admins', can('admins.manage'), async (req, res) => {
  const d = parse(z.object({ name: text(2, 80, 'Name'), email: z.string().trim().toLowerCase().email('Enter a valid email address'), roleId: text(1, 40, 'Role'), password: passwordRule }), req.body);
  if (!await one(pool, 'SELECT 1 FROM roles WHERE id=$1', [d.roleId])) throw bad('Choose a role.');
  guardTop(req, d.roleId);
  const a = await one(pool, 'INSERT INTO admin_users(name,email,role_id,password_hash) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id', [d.name, d.email, d.roleId, await hashSecret(d.password)]);
  if (!a) throw conflict('An administrator already uses that email.');
  await audit(pool, actor(req), 'admin.created', ['admin', a.id], { email: d.email, role: d.roleId }); res.status(201).json(a);
});
r.patch('/admins/:id', can('admins.manage'), async (req, res) => {
  const d = parse(z.object({ roleId: text(1, 40, 'Role'), status: z.enum(['active', 'disabled']), password: passwordRule.optional() }), req.body), id = uuid(req.params.id);
  if (id === req.admin.id) throw denied('You cannot change your own role or status.');
  if (!await one(pool, 'SELECT 1 FROM roles WHERE id=$1', [d.roleId])) throw bad('Choose a role.');
  await tx(async c => {
    const was = await one(c, 'SELECT role_id FROM admin_users WHERE id=$1 FOR UPDATE', [id]); if (!was) throw missing();
    guardTop(req, was.role_id, d.roleId);
    await c.query('UPDATE admin_users SET role_id=$2, status=$3, password_hash=coalesce($4,password_hash), failed_logins=0, locked_until=NULL WHERE id=$1', [id, d.roleId, d.status, d.password ? await hashSecret(d.password) : null]);
    if (d.status === 'disabled' || d.password) await c.query('DELETE FROM sessions WHERE admin_id=$1', [id]);
    await audit(c, actor(req), 'admin.updated', ['admin', id], { roleId: d.roleId, status: d.status, passwordReset: !!d.password });
  });
  res.json({ ok: true });
});
r.get('/audit', can('audit.view'), async (req, res) => {
  const w = new Where(), q = req.query;
  if (q.q) w.add('(l.action ILIKE ? OR l.details::text ILIKE ? OR a.name ILIKE ?)', like(q.q), like(q.q), like(q.q));
  if (q.actor) w.add('l.actor_type=?', q.actor);
  dateRange(req, w, 'l.created_at');
  res.json(await page(req, `l.*, coalesce(a.name, p.first_name||' '||p.last_name, 'System') who`, 'audit_logs l LEFT JOIN admin_users a ON a.id=l.actor_id LEFT JOIN customer_profiles p ON p.user_id=l.actor_id', w, 'l.id DESC', 40));
});
// A code on its way to a real inbox is hidden from staff, in search too.
const OUTBOX_BODY = `(CASE WHEN secret AND (status<>'held' OR subject='${ADMIN_CODE}') THEN 'One-time code, hidden.' ELSE body END)`;
r.get('/outbox', can('outbox.view'), async (req, res) => { const w = new Where(); if (req.query.q) w.add(`(recipient ILIKE ? OR ${OUTBOX_BODY} ILIKE ?)`, like(req.query.q), like(req.query.q)); res.json(await page(req, `id, channel, recipient, subject, ${OUTBOX_BODY} body, status, error, created_at`, 'message_outbox', w, 'id DESC')); });
