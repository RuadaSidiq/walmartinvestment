// Notifications on the customer's own phone, through the browser's push service. Nothing here needs a paid provider.
import { Router } from 'express';
import * as webpush from 'web-push';
import { z } from 'zod';
import { many, one, pool, type Db } from './db.ts';
import { customerAuth, hit, parse } from './http.ts';
import { decrypt, encrypt } from './crypto.ts';
import { config } from './config.ts';
async function keys() {
  const get = () => one(pool, 'SELECT * FROM push_keys');
  let k = await get();
  if (!k) { const n = webpush.generateVAPIDKeys(); await pool.query('INSERT INTO push_keys VALUES (1,$1,$2) ON CONFLICT DO NOTHING', [n.publicKey, encrypt(n.privateKey)]); k = await get(); }
  return { publicKey: k.public_key as string, privateKey: decrypt(k.private_key_enc) };
}
// The browser supplies this address and the server calls it, so only the real push services are accepted.
const HOSTS = /^(fcm\.googleapis\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*notify\.windows\.com)$/;
const endpoint = z.string().max(1000).refine(s => { try { const u = new URL(s); return u.protocol === 'https:' && !u.port && !u.username && HOSTS.test(u.hostname); } catch { return false; } }, 'This browser cannot receive notifications');
const key = z.string().regex(/^[\w-]+=*$/).max(200);
export const pushRoutes = Router();
pushRoutes.use('/push', customerAuth);
pushRoutes.get('/push/key', async (_q, res) => res.json({ key: (await keys()).publicKey }));
pushRoutes.post('/push/subscribe', async (req, res) => {
  hit('push:' + req.user.id, 20, 3600);
  const d = parse(z.object({ endpoint, keys: z.object({ p256dh: key, auth: key }) }), req.body);
  // A shared phone belongs to whoever signed in last.
  await pool.query(`INSERT INTO push_subscriptions(user_id,endpoint,p256dh,auth) VALUES ($1,$2,$3,$4) ON CONFLICT (endpoint) DO UPDATE SET user_id=$1, p256dh=$3, auth=$4, created_at=now()`, [req.user.id, d.endpoint, d.keys.p256dh, d.keys.auth]);
  await pool.query('DELETE FROM push_subscriptions WHERE user_id=$1 AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 5)', [req.user.id]);
  res.status(201).json({ ok: true });
});
pushRoutes.post('/push/unsubscribe', async (req, res) => { const d = parse(z.object({ endpoint: z.string().max(1000) }), req.body); await pool.query('DELETE FROM push_subscriptions WHERE endpoint=$1 AND user_id=$2', [d.endpoint, req.user.id]); res.json({ ok: true }); });
type Send = (s: { endpoint: string; keys: { p256dh: string; auth: string } }, body: string) => Promise<unknown>;
async function sender(): Promise<Send> {
  const vapidDetails = { subject: config.origin.startsWith('https:') ? config.origin : 'mailto:push@crestfield.example', ...await keys() };
  return (s, body) => webpush.sendNotification(s, body, { vapidDetails, TTL: 86400, urgency: 'high', timeout: 10_000 });
}
/** Sends what is waiting. One try each: the notification is always in the app as well. */
export async function deliverPush(send?: Send) {
  const { rows } = await pool.query(`UPDATE notifications SET push_pending=false WHERE id IN (SELECT id FROM notifications WHERE push_pending ORDER BY id LIMIT 50) RETURNING id, user_id, kind, title, body, link, meta, (SELECT photo FROM customer_profiles p WHERE p.user_id=(notifications.meta->>'personId')::uuid) photo`);
  if (!rows.length) return;
  send ??= await sender();
  await Promise.all(rows.map(async n => { for (const s of await many(pool as Db, 'SELECT * FROM push_subscriptions WHERE user_id=$1', [n.user_id]))
    await send!({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ id: n.id, title: n.title, body: n.meta.note ? `“${n.meta.note}”\n${n.body}` : n.body, link: n.link ?? '/notifications', photo: n.photo?.startsWith('/api/media/') ? n.photo : undefined, money: !!n.meta.amount }))
      .catch(async e => { if ([404, 410].includes(e?.statusCode)) await pool.query('DELETE FROM push_subscriptions WHERE id=$1', [s.id]); else console.error('push', e?.statusCode ?? e?.code ?? 'failed'); }); }));
}
