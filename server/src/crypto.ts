import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { config } from './config.ts';
const N = 32768, r = 8, p = 1;
const derive = (pw: string, salt: Buffer) => new Promise<Buffer>((ok, no) =>
  scrypt(pw.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 64 * 1024 * 1024 }, (e, k) => e ? no(e) : ok(k)));
export async function hashSecret(pw: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await derive(pw, salt)).toString('base64')}`;
}
export async function verifySecret(pw: string, stored: string) {
  const [, s, h] = stored.split('$');
  return timingSafeEqual(await derive(pw, Buffer.from(s, 'base64')), Buffer.from(h, 'base64'));
}
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const token = () => randomBytes(32).toString('base64url');
export const numericCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
/** Keyed hash, so six-digit codes cannot be brute-forced from a database copy. */
export const codeHash = (s: string) => createHmac('sha256', config.encryptionKey).update('code:' + s).digest('hex');
export function encrypt(plain: string) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', config.encryptionKey, iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function decrypt(enc: string) {
  const b = Buffer.from(enc, 'base64'), d = createDecipheriv('aes-256-gcm', config.encryptionKey, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret() { return Array.from(randomBytes(32), b => B32[b & 31]).join(''); }
export function totpAt(secret: string, step: number) {
  let bits = ''; for (const ch of secret) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map(x => parseInt(x, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', key).update(msg).digest(), o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
export const totpStep = () => Math.floor(Date.now() / 30000);
/** Returns the matched time step, or 0. Steps at or before lastStep are refused so a code works once. */
export function checkTotp(secret: string, code: string, lastStep: number) {
  const now = totpStep();
  for (const s of [now - 1, now, now + 1])
    if (s > lastStep && timingSafeEqual(Buffer.from(totpAt(secret, s)), Buffer.from(code.padStart(6, ' ').slice(0, 6)))) return s;
  return 0;
}
const REF = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
export const refCode = (n = 10) => Array.from({ length: n }, () => REF[randomInt(REF.length)]).join('');
export const sign = (body: string, ts: string) => createHmac('sha256', config.webhookSecret).update(ts + '.' + body).digest('hex');
export function verifySignature(body: string, ts: string, sig: string) {
  const a = Buffer.from(sign(body, ts)), b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b) && Math.abs(Date.now() / 1000 - Number(ts)) < 300;
}
