import { Router } from 'express';
import { z } from 'zod';
import { lock, many, one, pool, tx, type Tx } from './db.ts';
import { actor, clearSession, customerAuth, hit, isDate, limit, loadSession, parse, startSession, text, uuid } from './http.ts';
import { AppError, bad, conflict, missing } from './errors.ts';
import { checkTotp, codeHash, decrypt, encrypt, hashSecret, newTotpSecret, numericCode, refCode, verifySecret } from './crypto.ts';
import { audit } from './audit.ts';
import { notify, outbox } from './notify.ts';
import { deliverable } from './email.ts';
import { walletCode } from './ledger.ts';
import { BRAND } from './brand.ts';
import { levelOf, limitsFor } from './limits.ts';
import { getSetting } from './settings.ts';
import { asks, checkInvite } from './access.ts';
import { phoneKey } from './phone.ts';
import { cleanJpeg } from './people.ts';

export const passwordRule = z.string().min(10, 'Use at least 10 characters').max(128).refine(p => /[a-z]/i.test(p) && /\d/.test(p), 'Use letters and at least one number');
const pinRule = z.string().regex(/^\d{4}$/, 'The PIN is 4 digits').refine(p => !/^(\d)\1{3}$/.test(p) && !'0123456789'.includes(p) && !'9876543210'.includes(p), 'Choose a PIN that is harder to guess');
export const phoneRule = z.string().transform(phoneKey).pipe(z.string().regex(/^\+?\d{9,15}$/, 'Enter a valid phone number'));
// Names appear in emails to other people, so nothing that could become a link.
const nameRule = (label: string) => text(1, 60, label).refine(s => /^[\p{L}\p{M} .'’-]+$/u.test(s) && !/\.[^ ]/.test(s), `${label} can only use letters, spaces, hyphens and apostrophes`);
/** Staff-side and seed shape. The public form sends one full name. */
export const newCustomer = z.object({
  firstName: nameRule('First name'), lastName: nameRule('Last name'),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(200), password: passwordRule,
});
export const fullName = text(1, 120, 'Full name').transform((s, x) => {
  const [firstName, ...rest] = s.split(/\s+/), lastName = rest.join(' '), r = newCustomer.pick({ firstName: true, lastName: true }).safeParse({ firstName, lastName });
  if (!lastName) { x.addIssue({ code: 'custom', message: 'Enter your first and last name' }); return z.NEVER; }
  if (!r.success) { x.addIssue({ code: 'custom', message: 'Names can only use letters, spaces, hyphens and apostrophes' }); return z.NEVER; }
  return r.data;
});
export const signUp = z.object({ fullName, email: newCustomer.shape.email, password: passwordRule, confirmPassword: z.string() })
  .refine(d => d.password === d.confirmPassword, { path: ['confirmPassword'], message: 'The passwords do not match' })
  .transform(d => ({ ...d.fullName, email: d.email, password: d.password }));
export async function createCustomer(c: Tx, d: z.infer<typeof newCustomer> & { phone?: string }, sample = false) {
  if (await one(c, 'SELECT 1 FROM users WHERE email=$1', [d.email])) throw conflict('An account already uses that email.', 'exists');
  if (d.phone && await one(c, 'SELECT 1 FROM users WHERE phone=$1', [d.phone])) throw conflict('An account already uses that phone number.', 'exists');
  const u = await one(c, 'INSERT INTO users(email,phone,password_hash,is_demo) VALUES ($1,$2,$3,$4) RETURNING *', [d.email, d.phone ?? null, await hashSecret(d.password), sample]);
  await c.query('INSERT INTO customer_profiles(user_id,first_name,last_name,account_number) VALUES ($1,$2,$3,$4)', [u.id, d.firstName, d.lastName, 'CF' + refCode(8)]);
  const a = await one(c, `INSERT INTO ledger_accounts(code,name,type,normal_side) VALUES ($1,$2,'liability','C') RETURNING id`, [walletCode(u.id), 'Customer wallet']);
  await c.query('INSERT INTO wallets(user_id,ledger_account_id) VALUES ($1,$2)', [u.id, a.id]);
  await notify(c, u.id, 'welcome', { name: d.firstName }, '/profile');
  return u;
}
export const ADMIN_CODE = `Your ${BRAND} admin code`;
async function issueCode(c: Tx, user: { id: string; email: string; phone: string | null }, purpose: 'email' | 'phone' | 'reset') {
  const code = numericCode();
  await c.query('UPDATE verification_codes SET used_at=now() WHERE user_id=$1 AND purpose=$2 AND used_at IS NULL', [user.id, purpose]);
  await c.query(`INSERT INTO verification_codes(user_id,purpose,code_hash,expires_at) VALUES ($1,$2,$3,now()+interval '15 minutes')`, [user.id, purpose, codeHash(user.id + purpose + code)]);
  const who = await one(c, 'SELECT first_name FROM customer_profiles WHERE user_id=$1', [user.id]);
  const [subject, intro] = purpose === 'reset' ? [`Reset your ${BRAND} password`, 'We received a request to reset your password. Enter this code to choose a new one.'] : [`Your ${BRAND} verification code`, 'Thank you for choosing us. Please enter this code to confirm your email address.'];
  await outbox(c, purpose === 'phone' ? 'sms' : 'email', purpose === 'phone' ? user.phone! : user.email, subject, `Your ${BRAND} ${purpose === 'reset' ? 'password reset' : 'verification'} code is ${code}. It expires in 15 minutes. If you did not request it, you can safely ignore this message.`, { live: purpose !== 'phone', secret: true, meta: { hi: who?.first_name, intro } });
  return code;
}
/** The staff outbox never shows this code, sent or not, so staff cannot use it to take over a higher login. */
export async function issueAdminCode(c: Tx, a: { id: string; email: string }) {
  const code = numericCode();
  await c.query('UPDATE verification_codes SET used_at=now() WHERE admin_id=$1 AND used_at IS NULL', [a.id]);
  await c.query(`INSERT INTO verification_codes(admin_id,purpose,code_hash,expires_at) VALUES ($1,'reset',$2,now()+interval '15 minutes')`, [a.id, codeHash(a.id + 'reset' + code)]);
  await outbox(c, 'email', a.email, ADMIN_CODE, `Your ${BRAND} administrator password reset code is ${code}. It expires in 15 minutes. If you did not request it, you can safely ignore this email.`, { live: true, secret: true, meta: { link: '/admin', intro: 'We received a request to reset your administrator password. Enter this code on the admin page to choose a new one.' } });
}
export async function useCode(userId: string, purpose: string, code: string, owner: 'user_id' | 'admin_id' = 'user_id') {
  const r = await one(pool, `UPDATE verification_codes SET attempts=attempts+1 WHERE id=(SELECT id FROM verification_codes
    WHERE ${owner}=$1 AND purpose=$2 AND used_at IS NULL AND expires_at>now() AND attempts<5 ORDER BY id DESC LIMIT 1) RETURNING *`, [userId, purpose]);
  const ok = r && r.code_hash === codeHash(userId + purpose + code) && (await pool.query('UPDATE verification_codes SET used_at=now() WHERE id=$1 AND used_at IS NULL', [r.id])).rowCount;
  if (!ok) throw bad('That code is wrong or has expired.', 'bad_code');
}
export const safeUser = (u: any) => ({
  id: u.id, email: u.email, phone: u.phone, firstName: u.first_name, lastName: u.last_name, accountNumber: u.account_number, kycStatus: u.kyc_status,
  emailVerified: !!u.email_verified_at, phoneVerified: !!u.phone_verified_at, hasPin: !!u.pin_hash, totpEnabled: u.totp_enabled, level: levelOf(u), photo: u.photo, discoverable: u.discoverable, restrictions: u.restrictions,
});

/** Shared password step for customers and administrators, with lockout. */
export async function passwordLogin(table: 'users' | 'admin_users', email: string, password: string) {
  const u = await one(pool, `SELECT * FROM ${table} WHERE email=$1`, [email]);
  const wrong = new AppError(401, 'bad_login', 'Email or password is incorrect.');
  if (!u) { await hashSecret(password); throw wrong; } // same work either way
  if (u.locked_until && new Date(u.locked_until) > new Date()) throw new AppError(423, 'locked', 'Too many failed sign-ins. Try again in 15 minutes.');
  // Phones often add a space when a password is pasted or suggested.
  if (!await verifySecret(password, u.password_hash) && (password === password.trim() || !await verifySecret(password.trim(), u.password_hash))) {
    await pool.query(`UPDATE ${table} SET failed_logins = CASE WHEN failed_logins>=4 THEN 0 ELSE failed_logins+1 END,
      locked_until = CASE WHEN failed_logins>=4 THEN now()+interval '15 minutes' END WHERE id=$1`, [u.id]);
    throw wrong;
  }
  await pool.query(`UPDATE ${table} SET failed_logins=0, locked_until=NULL WHERE id=$1`, [u.id]);
  return u;
}
export async function useTotp(table: 'users' | 'admin_users', id: string, code: string) {
  hit('totp:' + id, 8, 600);
  const u = await one(pool, `SELECT totp_secret_enc, totp_last_step FROM ${table} WHERE id=$1`, [id]);
  const step = u?.totp_secret_enc ? checkTotp(decrypt(u.totp_secret_enc), code, u.totp_last_step) : 0;
  const ok = step && (await pool.query(`UPDATE ${table} SET totp_last_step=$2 WHERE id=$1 AND totp_last_step<$2`, [id, step])).rowCount;
  if (!ok) throw bad('That authenticator code is not correct.', 'bad_code');
}
export function totpRoutes(r: Router, table: 'users' | 'admin_users', who: (req: any) => any) {
  const code = z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') });
  r.post('/security/totp/setup', async (req, res) => {
    const u = who(req);
    if (u.totp_enabled) throw conflict('Two-factor sign-in is already on.');
    const secret = newTotpSecret();
    await pool.query(`UPDATE ${table} SET totp_secret_enc=$2, totp_last_step=0 WHERE id=$1 AND NOT totp_enabled`, [u.id, encrypt(secret)]);
    res.json({ secret, uri: `otpauth://totp/${encodeURIComponent(BRAND + ':' + u.email)}?secret=${secret}&issuer=${encodeURIComponent(BRAND)}` });
  });
  for (const on of [true, false]) r.post('/security/totp/' + (on ? 'enable' : 'disable'), async (req, res) => {
    const u = who(req);
    if (u.totp_enabled === on) throw conflict('Nothing to change.');
    await useTotp(table, u.id, parse(code, req.body).code);
    await pool.query(`UPDATE ${table} SET totp_enabled=$2, totp_secret_enc = CASE WHEN $2 THEN totp_secret_enc END WHERE id=$1`, [u.id, on]);
    await audit(pool, actor(req), on ? 'security.totp_enabled' : 'security.totp_disabled');
    if (table === 'users') await notify(pool, u.id, 'security', { event: `Two-factor sign-in was turned ${on ? 'on' : 'off'}` });
    res.json({ ok: true });
  });
}

export const authRoutes = Router();
const r = authRoutes;
r.post('/register', limit('register', 10, 3600), async (req, res) => {
  const d = parse(signUp, req.body);
  await checkInvite(req.body.inviteCode);
  const u = await tx(async c => { const u = await createCustomer(c, d); await audit(c, { type: 'customer', id: u.id, ip: req.ip }, 'customer.registered', ['customer', u.id]); return u; });
  await startSession(res, req, pool, 'c', u.id, false);
  res.status(201).json({ ok: true });
});
r.post('/login', limit('login', 30, 900), async (req, res) => {
  const d = parse(z.object({ email: z.string().trim().toLowerCase(), password: z.string().min(1, 'Enter your password').max(128) }), req.body);
  const u = await passwordLogin('users', d.email, d.password).catch(async e => {
    // Staff often land here by habit. Only someone with the right password is told, and nothing is opened for them.
    if (e.code === 'bad_login' && await passwordLogin('admin_users', d.email, d.password).then(a => a.status === 'active', () => false)) throw new AppError(409, 'staff_login', 'This is an administrator login. Sign in on the admin page.');
    throw e;
  });
  if (u.status !== 'active') throw new AppError(403, 'suspended', 'This account is suspended. Contact support.');
  await startSession(res, req, pool, 'c', u.id, u.totp_enabled);
  if (!u.totp_enabled) { await audit(pool, { type: 'customer', id: u.id, ip: req.ip }, 'customer.login'); }
  res.json({ mfaRequired: u.totp_enabled });
});
r.post('/login/totp', limit('totp', 20, 900), async (req, res) => {
  const s = await loadSession(req, 'c');
  if (!s?.mfa_pending) throw new AppError(401, 'unauthenticated', 'Please sign in again.');
  await useTotp('users', s.user_id!, String(req.body?.code ?? ''));
  await pool.query('DELETE FROM sessions WHERE token_hash=$1', [s.token_hash]);
  await startSession(res, req, pool, 'c', s.user_id!, false);
  await audit(pool, { type: 'customer', id: s.user_id, ip: req.ip }, 'customer.login', undefined, { mfa: true });
  res.json({ ok: true });
});
r.post('/logout', async (req, res) => {
  const s = await loadSession(req, 'c');
  if (s) await pool.query('DELETE FROM sessions WHERE token_hash=$1', [s.token_hash]);
  clearSession(res, 'c'); res.json({ ok: true });
});
r.post('/password/forgot', limit('forgot', 5, 900), async (req, res) => {
  const { email } = parse(z.object({ email: z.string().trim().toLowerCase().email('Enter a valid email address') }), req.body);
  hit('forgot:' + email, 4, 3600); // per address too, known or not, so nobody's inbox can be flooded
  const u = await one(pool, 'SELECT * FROM users WHERE email=$1', [email]);
  if (u) await tx(c => issueCode(c, u, 'reset'));
  else if (await one(pool, `SELECT 1 FROM admin_users WHERE email=$1 AND status='active'`, [email]))
    await outbox(pool, 'email', email, `Your ${BRAND} login`, 'Someone asked to reset this password on the customer page. This email belongs to an administrator, so reset it on the admin page with "Forgot password?".', { live: true, meta: { link: '/admin' } });
  res.json({ ok: true }); // identical whether or not the account exists
});
r.post('/password/reset', limit('reset', 10, 900), async (req, res) => {
  const d = parse(z.object({ email: z.string().trim().toLowerCase(), code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'), password: passwordRule }), req.body);
  const u = await one(pool, 'SELECT id FROM users WHERE email=$1', [d.email]);
  if (!u) throw bad('That code is wrong or has expired.', 'bad_code');
  await useCode(u.id, 'reset', d.code);
  const h = await hashSecret(d.password);
  await tx(async c => {
    await c.query('UPDATE users SET password_hash=$2, failed_logins=0, locked_until=NULL WHERE id=$1', [u.id, h]);
    await c.query('DELETE FROM sessions WHERE user_id=$1', [u.id]);
    await notify(c, u.id, 'security', { event: 'Your password was reset and all devices were signed out' });
    await audit(c, { type: 'customer', id: u.id, ip: req.ip }, 'customer.password_reset');
  });
  res.json({ ok: true });
});

export const profileRoutes = Router();
const p = profileRoutes;
p.use(customerAuth);
p.get('/me', async (req, res) => {
  const s = await allLevels();
  const prof = await one(pool, 'SELECT date_of_birth, address, city, country FROM customer_profiles WHERE user_id=$1', [req.user.id]);
  const unread = (await one(pool, 'SELECT count(*) n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [req.user.id])).n;
  const kyc = await one(pool, 'SELECT status, reason, document_type, created_at FROM kyc_records WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1', [req.user.id]);
  // The oldest unread message from staff, shown as a pop-up until it is closed.
  const popup = await one(pool, `SELECT id, title, body, link FROM notifications WHERE user_id=$1 AND kind IN ('admin_message','info_request') AND read_at IS NULL AND created_at>now()-interval '14 days' ORDER BY id LIMIT 1`, [req.user.id]);
  const requests = await many(pool, `SELECT id, title FROM info_requests WHERE user_id=$1 AND status='open' ORDER BY created_at LIMIT 5`, [req.user.id]);
  res.json({ popup: popup ?? null, requests, user: { ...safeUser(req.user), dateOfBirth: prof.date_of_birth, address: prof.address, city: prof.city, country: prof.country }, unread, kyc, ask: await asks(), levels: s,
    limits: await limitsFor(req.user) });
});
const allLevels = () => getSetting('levels');
p.patch('/me', async (req, res) => {
  const d = parse(z.object({ fullName, phone: phoneRule.nullable() }), req.body), n = d.fullName;
  if (req.user.kyc_status !== 'none' && req.user.kyc_status !== 'rejected' && (n.firstName !== req.user.first_name || n.lastName !== req.user.last_name)) throw conflict('Your name is locked once your profile is submitted. Contact support to change it.');
  if (d.phone && await one(pool, 'SELECT 1 FROM users WHERE phone=$1 AND id<>$2', [d.phone, req.user.id])) throw conflict('Another account already uses that phone number.', 'exists');
  await tx(async c => {
    await c.query('UPDATE customer_profiles SET first_name=$2,last_name=$3 WHERE user_id=$1', [req.user.id, n.firstName, n.lastName]);
    await c.query('UPDATE users SET phone_verified_at=CASE WHEN phone IS NOT DISTINCT FROM $2 THEN phone_verified_at END, phone=$2 WHERE id=$1', [req.user.id, d.phone]);
    await audit(c, actor(req), 'customer.profile_updated');
  });
  res.json({ ok: true });
});
/** Only for an address nobody has confirmed yet, so a typing mistake at sign-up does not lock anyone out. */
p.post('/me/email', async (req, res) => {
  const d = parse(z.object({ email: newCustomer.shape.email, password: z.string().max(128) }), req.body);
  if (req.user.email_verified_at) throw conflict('Your email is confirmed. Contact support to change it.');
  hit('email:' + req.user.id, 5, 3600);
  if (!await verifySecret(d.password, req.user.password_hash)) throw new AppError(403, 'wrong_password', 'Your password is not correct.');
  if (await one(pool, 'SELECT 1 FROM users WHERE email=$1 AND id<>$2', [d.email, req.user.id])) throw conflict('An account already uses that email.', 'exists');
  await tx(async c => {
    if (!(await c.query('UPDATE users SET email=$2 WHERE id=$1 AND email_verified_at IS NULL', [req.user.id, d.email])).rowCount) throw conflict('Your email is confirmed. Contact support to change it.');
    await c.query(`UPDATE verification_codes SET used_at=now() WHERE user_id=$1 AND used_at IS NULL`, [req.user.id]); // a code sent to the old address proves nothing about the new one
    await audit(c, actor(req), 'customer.email_changed');
  });
  res.json({ ok: true });
});
p.post('/verify/:what/send', async (req, res) => {
  const what = parse(z.enum(['email', 'phone']), req.params.what);
  if (what === 'phone' && !req.user.phone) throw conflict('Add a phone number first.');
  // Opening the page again, as phones do after a look at the inbox, must not cancel the code already sent.
  if (req.body?.auto && what === 'email' && deliverable(req.user.email) && await one(pool, `SELECT 1 FROM verification_codes WHERE user_id=$1 AND purpose='email' AND used_at IS NULL AND attempts<5 AND expires_at>now()+interval '3 minutes'`, [req.user.id])) return void res.json({ sent: true });
  hit('verify:' + req.user.id, 6, 900);
  const code = await tx(c => issueCode(c, req.user, what));
  // Shown on screen only when nothing is really sent; otherwise it would prove nothing.
  res.json(what === 'email' && deliverable(req.user.email) ? { sent: true } : { code });
});
p.post('/verify/:what/confirm', async (req, res) => {
  const what = parse(z.enum(['email', 'phone']), req.params.what);
  await useCode(req.user.id, what, String(req.body?.code ?? ''));
  await pool.query(`UPDATE users SET ${what}_verified_at=now() WHERE id=$1`, [req.user.id]);
  await audit(pool, actor(req), `customer.${what}_verified`);
  res.json({ ok: true });
});
p.post('/security/pin', async (req, res) => {
  const d = parse(z.object({ pin: pinRule, password: z.string().max(128).default('') }), req.body);
  // The first PIN straight after signing in needs no password again.
  const fresh = !req.user.pin_hash && Date.now() - new Date(req.session!.created_at).getTime() < 30 * 60_000;
  hit('pin:' + req.user.id, 8, 900);
  if (!fresh && !await verifySecret(d.password, req.user.password_hash)) throw new AppError(403, 'wrong_password', d.password ? 'Your password is not correct.' : 'Enter your password to save the PIN.');
  await pool.query('UPDATE users SET pin_hash=$2, failed_pins=0, pin_locked_until=NULL WHERE id=$1', [req.user.id, await hashSecret(d.pin)]);
  if (req.user.pin_hash) await notify(pool, req.user.id, 'security', { event: 'Your transaction PIN was changed' });
  await audit(pool, actor(req), 'security.pin_set');
  res.json({ ok: true });
});
p.post('/security/password', async (req, res) => {
  const d = parse(z.object({ current: z.string().max(128), password: passwordRule }), req.body);
  hit('pw:' + req.user.id, 8, 900);
  if (!await verifySecret(d.current, req.user.password_hash)) throw new AppError(403, 'wrong_password', 'Your current password is not correct.');
  const h = await hashSecret(d.password);
  await tx(async c => {
    await c.query('UPDATE users SET password_hash=$2 WHERE id=$1', [req.user.id, h]);
    await c.query('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2', [req.user.id, req.session!.token_hash]);
    await notify(c, req.user.id, 'security', { event: 'Your password was changed' });
    await audit(c, actor(req), 'security.password_changed');
  });
  res.json({ ok: true });
});
totpRoutes(p, 'users', req => req.user);
p.get('/security/sessions', async (req, res) => res.json({
  sessions: (await many(pool, 'SELECT token_hash, ip, user_agent, created_at, last_seen_at FROM sessions WHERE user_id=$1 AND expires_at>now() ORDER BY last_seen_at DESC', [req.user.id]))
    .map(s => ({ id: s.token_hash.slice(0, 16), ip: s.ip, userAgent: s.user_agent, createdAt: s.created_at, lastSeen: s.last_seen_at, current: s.token_hash === req.session!.token_hash })),
  passkeys: await many(pool, 'SELECT id, name, created_at FROM passkeys WHERE user_id=$1', [req.user.id]),
}));
p.delete('/security/sessions', async (req, res) => {
  await pool.query('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2', [req.user.id, req.session!.token_hash]);
  await audit(pool, actor(req), 'security.sessions_revoked'); res.json({ ok: true });
});
const ssnRule = z.string().transform(s => s.replace(/\D/g, '')).pipe(z.string().regex(/^(?!000|666|9)\d{3}(?!00)\d{2}(?!0000)\d{4}$/, 'Enter the 9 digits of your Social Security number'));
const idPhoto = (side: string) => z.string({ error: `Add a photo of the ${side}` }).min(1, `Add a photo of the ${side}`).max(1_400_000, 'Use a smaller picture');
/** Second stage of sign-up, asking only for what is switched on in Settings. It cannot be skipped, and comes after the email is confirmed. requireProfile refuses transactions until it is approved. */
p.post('/kyc', async (req, res) => {
  if (!req.user.email_verified_at) throw new AppError(403, 'confirm_email', 'Confirm your email first.');
  const today = new Date(), adult = new Date(Date.UTC(today.getUTCFullYear() - 18, today.getUTCMonth(), today.getUTCDate())).toISOString().slice(0, 10), ask = await asks();
  // Anything not asked for is dropped here, so it is never stored.
  const d = parse(z.object({
    ...(ask.phone && { phone: phoneRule }), ...(ask.address && { country: text(2, 80, 'Country'), address: text(5, 200, 'Address') }),
    ...(ask.dateOfBirth && { dateOfBirth: z.string().refine(isDate, 'Enter your date of birth').refine(v => v >= '1900-01-01' && v <= adult, 'You must be 18 or older') }),
    ...(ask.ssn && { ssn: ssnRule }), ...(ask.idDocument && { idType: z.enum(['Driver’s license', 'State ID', 'Passport']), idFront: idPhoto('front'), ...(req.body?.idType !== 'Passport' && { idBack: idPhoto('back') }) }),
  }), req.body) as Partial<Record<'phone' | 'country' | 'address' | 'dateOfBirth' | 'ssn' | 'idType' | 'idFront' | 'idBack', string>>;
  if (['pending', 'approved'].includes(req.user.kyc_status)) throw conflict('Your profile is already ' + (req.user.kyc_status === 'pending' ? 'being reviewed.' : 'approved.'));
  const files = (['front', 'back'] as const).flatMap(side => { const b = side === 'front' ? d.idFront : d.idBack; return b ? [[side, encrypt(cleanJpeg(Buffer.from(b, 'base64'), 2000).toString('base64'))]] : []; });
  await tx(async c => {
    await lock(c, 'kyc', req.user.id);
    if (await one(c, `SELECT 1 FROM kyc_records WHERE user_id=$1 AND status='pending'`, [req.user.id])) throw conflict('Your profile is already being reviewed.');
    if (d.phone && await one(c, 'SELECT 1 FROM users WHERE phone=$1 AND id<>$2', [d.phone, req.user.id])) throw new AppError(409, 'exists', 'Another account already uses that phone number.', { fields: { phone: 'Another account already uses that phone number.' } });
    const k = await one(c, `INSERT INTO kyc_records(user_id,document_type,ssn_enc,ssn_last4) VALUES ($1,$2,$3,$4) RETURNING id`, [req.user.id, d.idType ?? 'Profile details', d.ssn ? encrypt(d.ssn) : null, d.ssn?.slice(-4) ?? null]);
    if (files.length) await c.query('DELETE FROM identity_files WHERE user_id=$1', [req.user.id]); // only the newest photos are kept
    for (const [side, data] of files) await c.query('INSERT INTO identity_files(user_id,kyc_id,side,data_enc) VALUES ($1,$2,$3,$4)', [req.user.id, k.id, side, data]);
    if (d.phone) await c.query('UPDATE users SET phone_verified_at=CASE WHEN phone IS NOT DISTINCT FROM $2 THEN phone_verified_at END, phone=$2 WHERE id=$1', [req.user.id, d.phone]);
    await c.query(`UPDATE customer_profiles SET kyc_status='pending', country=coalesce($2,country), address=coalesce($3,address), city=CASE WHEN $3::text IS NULL THEN city END, date_of_birth=coalesce($4,date_of_birth) WHERE user_id=$1`, [req.user.id, d.country ?? null, d.address ?? null, d.dateOfBirth ?? null]);
    await audit(c, actor(req), 'kyc.submitted', ['kyc', k.id]);
  });
  res.status(201).json({ ok: true });
});
p.get('/notifications', async (req, res) => res.json({ rows: await many(pool, `SELECT n.*, p.photo FROM notifications n LEFT JOIN customer_profiles p ON p.user_id=(n.meta->>'personId')::uuid WHERE n.user_id=$1 ORDER BY n.id DESC LIMIT 100`, [req.user.id]) }));
p.post('/notifications/:id/read', async (req, res) => { const id = String(req.params.id); if (/^\d{1,15}$/.test(id)) await pool.query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND id=$2 AND read_at IS NULL', [req.user.id, id]); res.json({ ok: true }); });
p.post('/notifications/read', async (req, res) => { await pool.query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL', [req.user.id]); res.json({ ok: true }); });
/** Something staff asked for. Only the person it was sent to can see or answer it, and only once. */
p.get('/requests/:id', async (req, res) => {
  const i = await one(pool, 'SELECT id, title, reason, status FROM info_requests WHERE id=$1 AND user_id=$2', [uuid(req.params.id), req.user.id]); if (!i) throw missing();
  res.json(i);
});
p.post('/requests/:id', async (req, res) => {
  hit('info:' + req.user.id, 20, 3600);
  const id = uuid(req.params.id), d = parse(z.object({ text: z.string().trim().max(5000, 'Use 5,000 characters or fewer').default(''), file: z.object({ kind: z.enum(['jpg', 'pdf']), data: z.string().min(1).max(4_100_000, 'Use a smaller file') }).optional() }), req.body);
  if (!d.text && !d.file) throw bad('Type your answer or add a file.');
  let raw = d.file && Buffer.from(d.file.data, 'base64');
  if (d.file?.kind === 'jpg') raw = cleanJpeg(raw!, 2000); else if (raw && raw.subarray(0, 5).toString('latin1') !== '%PDF-') throw bad('That file is not a PDF.');
  await tx(async c => {
    const i = await one(c, `UPDATE info_requests SET status='answered', answered_at=now(), answer_enc=$3, file_enc=$4, file_kind=$5 WHERE id=$1 AND user_id=$2 AND status='open' RETURNING id`, [id, req.user.id, d.text ? encrypt(d.text) : null, raw ? encrypt(raw.toString('base64')) : null, d.file?.kind ?? null]);
    if (!i) throw conflict('This was already sent, or is no longer needed.');
    await c.query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND link=$2 AND read_at IS NULL', [req.user.id, '/requests/' + id]);
    await audit(c, actor(req), 'info.answered', ['request', id], { file: d.file?.kind ?? null });
  });
  res.status(201).json({ ok: true });
});
/** Kept for staff in the admin, and mailed to the support address so someone can answer from their inbox. */
p.post('/support', async (req, res) => {
  hit('support:' + req.user.id, 5, 3600);
  const u = req.user, d = parse(z.object({ topic: z.enum(['A payment', 'My account', 'Investments', 'Something else']), message: text(10, 2000, 'Message') }), req.body);
  await tx(async c => {
    const m = await one(c, 'INSERT INTO support_messages(user_id,topic,body) VALUES ($1,$2,$3) RETURNING id', [u.id, d.topic, d.message]), to = (await getSetting('support', c)).email;
    if (to) await outbox(c, 'email', to, `${u.first_name} ${u.last_name} needs help: ${d.topic.toLowerCase()}`, d.message, { live: true, replyTo: u.email, meta: { rows: [['Customer', `${u.first_name} ${u.last_name}`], ['Account', u.account_number], ['Email', u.email], ['Phone', u.phone ?? 'Not given']], link: '/admin/support', button: 'Answer in the admin' } });
    await audit(c, actor(req), 'support.asked', ['support', m.id], { topic: d.topic });
  });
  res.status(201).json({ ok: true });
});
export { pinRule, uuid };
