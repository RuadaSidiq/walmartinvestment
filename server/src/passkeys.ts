// Biometric sign-in through WebAuthn platform authenticators (fingerprint, face, device PIN).
import { Router } from 'express';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { many, one, pool } from './db.ts';
import { config } from './config.ts';
import { BRAND } from './brand.ts';
import { actor, customerAuth, limit, startSession, uuid } from './http.ts';
import { AppError, bad } from './errors.ts';
import { audit } from './audit.ts';
import { notify } from './notify.ts';
const rpID = new URL(config.origin).hostname;
const store = async (challenge: string, userId: string | null) => (await one(pool, `INSERT INTO webauthn_challenges(user_id,challenge,expires_at) VALUES ($1,$2,now()+interval '5 minutes') RETURNING id`, [userId, challenge])).id;
const take = async (id: unknown, userId: string | null) => {
  const r = await one(pool, 'DELETE FROM webauthn_challenges WHERE id=$1 AND user_id IS NOT DISTINCT FROM $2 AND expires_at>now() RETURNING challenge', [uuid(id), userId]);
  if (!r) throw bad('That request expired. Try again.'); return r.challenge as string;
};
export const passkeyLogin = Router();
passkeyLogin.post('/login/passkey/options', limit('pk', 30, 900), async (_req, res) => {
  const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
  res.json({ options, challengeId: await store(options.challenge, null) });
});
passkeyLogin.post('/login/passkey', limit('pk2', 30, 900), async (req, res) => {
  const expectedChallenge = await take(req.body?.challengeId, null);
  const k = await one(pool, 'SELECT k.*, u.status FROM passkeys k JOIN users u ON u.id=k.user_id WHERE k.id=$1', [String(req.body?.response?.id ?? '')]);
  const fail = new AppError(401, 'bad_login', 'That passkey was not recognised.');
  if (!k) throw fail;
  const v = await verifyAuthenticationResponse({ response: req.body.response, expectedChallenge, expectedOrigin: config.origin, expectedRPID: rpID, requireUserVerification: true,
    credential: { id: k.id, publicKey: new Uint8Array(k.public_key), counter: k.counter } }).catch(() => null);
  if (!v?.verified) throw fail;
  if (k.status !== 'active') throw new AppError(403, 'suspended', 'This account is suspended. Contact support.');
  await pool.query('UPDATE passkeys SET counter=$2 WHERE id=$1', [k.id, v.authenticationInfo.newCounter]);
  await startSession(res, req, pool, 'c', k.user_id, false);
  await audit(pool, { type: 'customer', id: k.user_id, ip: req.ip }, 'customer.login', undefined, { passkey: true });
  res.json({ ok: true });
});
export const passkeyManage = Router();
passkeyManage.use('/security/passkeys', customerAuth);
passkeyManage.post('/security/passkeys/options', async (req, res) => {
  const existing = await many(pool, 'SELECT id FROM passkeys WHERE user_id=$1', [req.user.id]);
  const options = await generateRegistrationOptions({ rpName: BRAND, rpID, userName: req.user.email, userID: new TextEncoder().encode(req.user.id), excludeCredentials: existing,
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' } });
  res.json({ options, challengeId: await store(options.challenge, req.user.id) });
});
passkeyManage.post('/security/passkeys', async (req, res) => {
  const expectedChallenge = await take(req.body?.challengeId, req.user.id);
  const v = await verifyRegistrationResponse({ response: req.body.response, expectedChallenge, expectedOrigin: config.origin, expectedRPID: rpID, requireUserVerification: true }).catch(() => null);
  if (!v?.verified || !v.registrationInfo) throw bad('This device could not be registered.');
  const cr = v.registrationInfo.credential;
  await pool.query('INSERT INTO passkeys(id,user_id,public_key,counter,name) VALUES ($1,$2,$3,$4,$5)', [cr.id, req.user.id, Buffer.from(cr.publicKey), cr.counter, String(req.body?.name ?? 'This device').slice(0, 60)]);
  await notify(pool, req.user.id, 'security', { event: 'A biometric sign-in was added' });
  await audit(pool, actor(req), 'security.passkey_added');
  res.status(201).json({ ok: true });
});
passkeyManage.delete('/security/passkeys/:id', async (req, res) => {
  await pool.query('DELETE FROM passkeys WHERE id=$1 AND user_id=$2', [req.params.id, req.user.id]);
  await audit(pool, actor(req), 'security.passkey_removed'); res.json({ ok: true });
});
