// Finding someone to pay, profile pictures and who can find you.
import { Router } from 'express';
import { z } from 'zod';
import { many, one, pool, tx } from './db.ts';
import { actor, customerAuth, hit, parse, requireProfile, uuid } from './http.ts';
import { AppError, bad } from './errors.ts';
import { audit } from './audit.ts';
// Only a name, a picture and the end of the account number ever leave here.
const PERSON = `u.id, p.first_name||' '||p.last_name AS name, p.photo, p.kyc_status='approved' AS verified, right(p.account_number,4) AS tail`;
const FROM = 'users u JOIN customer_profiles p ON p.user_id=u.id';
const CAN = `u.status='active' AND NOT 'receive'=ANY(p.restrictions) AND u.id<>$1`;
export async function findPerson(me: string, where: string, value: string) {
  const u = await one(pool, `SELECT ${PERSON}, u.status, p.account_number, p.restrictions FROM ${FROM} WHERE ${where}`, [value]);
  if (!u || u.status !== 'active') throw new AppError(404, 'no_recipient', 'No active customer was found for those details.');
  if (u.id === me) throw bad('You cannot send money to yourself.');
  if (u.restrictions.includes('receive')) throw new AppError(409, 'cannot_receive', `${u.name} cannot receive money right now.`);
  return u;
}
/** Re-writes a JPEG without its metadata, which can hold the place a photo was taken. */
export function cleanJpeg(b: Buffer) {
  const no = () => bad('Use a JPEG picture.');
  if (b[0] !== 0xff || b[1] !== 0xd8) throw no();
  const keep = [b.subarray(0, 2)]; let i = 2, sized = false;
  while (true) {
    if (i + 4 > b.length || b[i] !== 0xff) throw no();
    const m = b[i + 1], len = b.readUInt16BE(i + 2), end = i + 2 + len;
    if (len < 2 || end > b.length) throw no();
    if (m >= 0xc0 && m <= 0xc2) { if (len < 8 || b.readUInt16BE(i + 5) > 1024 || b.readUInt16BE(i + 7) > 1024) throw bad('Use a smaller picture.'); sized = true; }
    if (m === 0xda) break;
    if (!((m >= 0xe0 && m <= 0xef) || m === 0xfe)) keep.push(b.subarray(i, end));
    i = end;
  }
  const last = b.lastIndexOf(Buffer.from([0xff, 0xd9]));
  if (!sized || last < i) throw no();
  return Buffer.concat([...keep, b.subarray(i, last + 2)]);
}
export const setPhoto = (userId: string, data: Buffer | null) => tx(async c => {
  const old = (await one(c, 'SELECT photo FROM customer_profiles WHERE user_id=$1 FOR UPDATE', [userId]))?.photo as string | null;
  const photo = data && '/api/media/' + (await one(c, `INSERT INTO media(mime,data,created_by) VALUES ('image/jpeg',$1,$2) RETURNING id`, [data, userId])).id;
  await c.query('UPDATE customer_profiles SET photo=$2 WHERE user_id=$1', [userId, photo]);
  if (old?.startsWith('/api/media/')) await c.query('DELETE FROM media WHERE id=$1 AND created_by=$2', [old.slice(11), userId]);
  return photo;
});
export const peopleRoutes = Router();
const r = peopleRoutes;
r.use(customerAuth);
r.get('/people', requireProfile, async (req, res) => {
  const me = req.user.id;
  const recent = await many(pool, `SELECT ${PERSON} FROM transactions t JOIN ${FROM} ON u.id=CASE WHEN t.user_id=$1 THEN t.counterparty_user_id ELSE t.user_id END
    WHERE t.type='transfer_internal' AND t.status='completed' AND (t.user_id=$1 OR t.counterparty_user_id=$1) AND ${CAN} GROUP BY u.id, p.user_id ORDER BY max(t.created_at) DESC LIMIT 8`, [me]);
  const saved = await many(pool, `SELECT ${PERSON} FROM beneficiaries b JOIN ${FROM} ON p.account_number=b.account WHERE b.user_id=$1 AND b.method='internal' AND ${CAN} ORDER BY b.label LIMIT 20`, [me]);
  // Real customers are never listed unprompted; only the sample people are.
  const sample = await many(pool, `SELECT ${PERSON} FROM ${FROM} WHERE u.is_demo AND p.discoverable AND ${CAN} ORDER BY p.first_name LIMIT 12`, [me]);
  const seen = new Set(recent.map(x => x.id));
  res.json({ recent, suggested: [...saved, ...sample].filter(x => !seen.has(x.id) && seen.add(x.id)).slice(0, 10) });
});
r.get('/people/search', requireProfile, async (req, res) => {
  hit('people:' + req.user.id, 150, 600); // plenty for typing names, too few to copy the customer list
  const q = parse(z.string().trim().min(2, 'Type at least two letters').max(200), req.query.q), start = q.replace(/\s+/g, ' ').replace(/[\\%_]/g, '\\$&') + '%';
  res.json({ rows: await many(pool, `SELECT * FROM (SELECT ${PERSON}, (p.account_number=upper($3) OR u.email=lower($3) OR u.phone=$4) IS TRUE AS exact, p.discoverable FROM ${FROM}
      WHERE ${CAN} AND (p.first_name||' '||p.last_name ILIKE $2 OR p.last_name ILIKE $2 OR p.account_number=upper($3) OR u.email=lower($3) OR u.phone=$4)) x
    WHERE exact OR discoverable ORDER BY exact DESC, name LIMIT 8`, [req.user.id, start, q, q.replace(/[\s()-]/g, '')]) });
});
r.get('/people/:id', requireProfile, async (req, res) => {
  hit('people:' + req.user.id, 150, 600);
  const { id, name, photo, verified, tail } = await findPerson(req.user.id, 'u.id=$1', uuid(req.params.id));
  res.json({ id, name, photo, verified, tail });
});
r.post('/me/photo', async (req, res) => {
  hit('photo:' + req.user.id, 20, 3600);
  const { data } = parse(z.object({ data: z.string().max(95_000, 'Use a smaller picture.') }), req.body);
  const photo = await setPhoto(req.user.id, cleanJpeg(Buffer.from(data, 'base64')));
  await audit(pool, actor(req), 'profile.photo_changed'); res.json({ photo });
});
r.delete('/me/photo', async (req, res) => { await setPhoto(req.user.id, null); await audit(pool, actor(req), 'profile.photo_removed'); res.json({ ok: true }); });
r.post('/me/discoverable', async (req, res) => {
  const { on } = parse(z.object({ on: z.boolean() }), req.body);
  await pool.query('UPDATE customer_profiles SET discoverable=$2 WHERE user_id=$1', [req.user.id, on]); res.json({ ok: true });
});
