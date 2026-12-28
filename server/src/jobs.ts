// Background work. An advisory lock keeps a second instance from doubling up.
import { pool } from './db.ts';
import { runReturns } from './returns.ts';
import { deliverPush } from './push.ts';
import { returnUnconfirmed } from './provider.ts';
import { deliverEmails, emailLive } from './email.ts';
/** One turn of the queues, for a host that only runs while it answers. Waits its turn, so nothing queued a moment ago is missed. */
export async function deliverQueued() {
  const c = await pool.connect();
  try { await c.query('SELECT pg_advisory_lock(75)'); try { await Promise.all([deliverPush(), emailLive && deliverEmails()]); } finally { await c.query('SELECT pg_advisory_unlock(75)'); } } finally { c.release(); }
}
/** Safe to run at any time: each day's returns are only worked out once. */
export async function daily() {
  await runReturns(); await returnUnconfirmed(); await pool.query('DELETE FROM sessions WHERE expires_at<now()'); await pool.query('DELETE FROM webauthn_challenges WHERE expires_at<now()');
}
/** `active` lets a host that bills by use stop the short timers, and so the database, between visits. */
export function startJobs(active = () => true) {
  async function exclusive(key: number, fn: () => Promise<unknown>) {
    const c = await pool.connect();
    try { if ((await c.query('SELECT pg_try_advisory_lock($1) ok', [key])).rows[0].ok) try { await fn(); } finally { await c.query('SELECT pg_advisory_unlock($1)', [key]); } } finally { c.release(); }
  }
  const every = (ms: number, key: number, fn: () => Promise<unknown>) => { let busy = false; return setInterval(() => { if (busy || !active()) return; busy = true; exclusive(key, fn).catch(console.error).finally(() => { busy = false; }); }, ms); };
  const hourly = () => exclusive(72, daily).catch(console.error);
  const timers = [every(2000, 74, () => deliverPush()), ...(emailLive ? [every(2000, 73, () => deliverEmails())] : []), setInterval(hourly, 3600_000)];
  hourly();
  return () => timers.forEach(clearInterval);
}
