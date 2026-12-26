// Vercel entry. The function stops once a reply is sent, so anything queued is delivered straight after each reply instead of on a timer.
import './production.ts';
import { timingSafeEqual } from 'node:crypto';
import express from 'express';
import { attachDatabasePool, waitUntil } from '@vercel/functions';
import { createApp } from '../server/src/app.ts';
import { pool } from '../server/src/db.ts';
import { deliverQueued, daily } from '../server/src/jobs.ts';
attachDatabasePool(pool);
let checked = 0, swept = 0;
async function afterReply(changed: boolean) {
  const now = Date.now();
  if (changed || now - checked > 60_000) { checked = now; await deliverQueued(); }
  if (now - swept > 3600_000) { swept = now; await daily(); }
}
const app = express();
app.disable('x-powered-by');
/** Called by Vercel once a day, so returns are worked out even when nobody visits. */
app.get('/api/cron', async (req, res) => {
  const want = Buffer.from('Bearer ' + (process.env.CRON_SECRET ?? '')), got = Buffer.from(req.headers.authorization ?? '');
  if (want.length < 20 || got.length !== want.length || !timingSafeEqual(got, want)) return void res.status(401).json({ error: { code: 'unauthenticated', message: 'Not allowed.' } });
  await daily(); await deliverQueued(); res.json({ ok: true });
});
app.use((req, res, next) => {
  waitUntil(new Promise<void>(done => res.once('close', done)).then(() => afterReply(req.method !== 'GET')).catch(e => console.error('after reply', e)));
  next();
});
app.use(createApp());
export default app;
