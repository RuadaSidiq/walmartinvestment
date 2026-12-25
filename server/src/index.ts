import { createApp } from './app.ts';
import { config } from './config.ts';
import { migrate } from './migrate.ts';
import { pool } from './db.ts';
import { settlePending } from './provider.ts';
import { runReturns } from './returns.ts';
import { deliverEmails, emailLive } from './email.ts';
import { baseline } from './baseline.ts';
await migrate(); await baseline();
const server = createApp().listen(config.port, () => console.log(`Crestfield demo on ${config.origin} (port ${config.port})`));
// Background work. An advisory lock keeps a second instance from doubling up.
let busy = false;
async function exclusive(key: number, fn: () => Promise<unknown>) {
  const c = await pool.connect();
  try { if ((await c.query('SELECT pg_try_advisory_lock($1) ok', [key])).rows[0].ok) try { await fn(); } finally { await c.query('SELECT pg_advisory_unlock($1)', [key]); } } finally { c.release(); }
}
const quick = setInterval(() => { if (busy) return; busy = true; exclusive(71, () => settlePending()).catch(console.error).finally(() => { busy = false; }); }, 3000);
let mailing = false;
const mail = setInterval(() => { if (!emailLive || mailing) return; mailing = true; exclusive(73, () => deliverEmails()).catch(console.error).finally(() => { mailing = false; }); }, 2000);
const hourly = () => exclusive(72, () => runReturns()).then(() => pool.query(`DELETE FROM sessions WHERE expires_at<now()`)).then(() => pool.query('DELETE FROM webauthn_challenges WHERE expires_at<now()')).catch(console.error);
hourly(); const slow = setInterval(hourly, 3600_000);
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { clearInterval(quick); clearInterval(mail); clearInterval(slow); server.close(() => pool.end().then(() => process.exit(0))); });
