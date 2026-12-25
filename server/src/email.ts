import { many, pool } from './db.ts';
import { config } from './config.ts';
import { BRAND, DEMO_LABEL } from './brand.ts';
export const emailLive = !!config.resendKey;
/** Reserved domains (all sample accounts use one) can never receive mail, so they are always held. */
export const deliverable = (to: string) => emailLive && !/(\.(example|test|invalid|localhost)|@example\.(com|net|org))$/i.test(to);
type Message = { id: string; recipient: string; subject: string; body: string; send_key: string; attempts: number; secret: boolean; created_at: Date };
type Outcome = { ok: boolean; retry?: boolean; error?: string };
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
export const html = (m: Pick<Message, 'subject' | 'body'>) => `<!doctype html><html><body style="margin:0;background:#F5F7F5;color:#202B25;font:16px/1.55 Arial,sans-serif">
<div style="background:#0B241A;color:#C8F169;padding:8px 24px;font-size:13px;font-weight:bold">${DEMO_LABEL}</div>
<div style="max-width:520px;padding:28px 24px"><p style="margin:0 0 22px;font-weight:bold;color:#123B2A">${BRAND}</p>
<h1 style="font-size:22px;line-height:1.3;margin:0 0 12px;border-top:1px solid #123B2A;padding-top:18px">${esc(m.subject.replace(`[${BRAND}] `, ''))}</h1>
<p style="margin:0 0 22px;white-space:pre-line">${esc(m.body.replace(`\n\n${DEMO_LABEL}.`, ''))}</p>
<p style="margin:0 0 26px"><a href="${esc(config.origin)}" style="color:#123B2A;font-weight:bold">Open ${BRAND}</a></p>
<p style="margin:0;border-top:1px solid #D5DDD7;padding-top:14px;font-size:13px;color:#5B6B62">This is a demonstration. Every balance, payment and return is simulated. If you did not open this account, ignore this message.</p></div></body></html>`;
export async function sendWithResend(m: Message): Promise<Outcome> {
  const res = await fetch('https://api.resend.com/emails', { method: 'POST', signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${config.resendKey}`, 'content-type': 'application/json', 'idempotency-key': m.send_key },
    body: JSON.stringify({ from: config.emailFrom, to: [m.recipient], subject: m.subject, text: m.body, html: html(m) }) });
  if (res.ok) return { ok: true };
  const e = await res.json().catch(() => null) as any;
  return { ok: false, retry: [408, 409, 429].includes(res.status) || res.status >= 500, error: String(e?.message ?? `Provider answered ${res.status}`).slice(0, 300) };
}
const CODE_LIFE = 15 * 60_000, MAX = 6;
/** Sends what is queued. The caller holds a lock; the provider also drops repeats of the same send_key. */
export async function deliverEmails(send: (m: Message) => Promise<Outcome> = sendWithResend) {
  for (const m of await many(pool, `SELECT * FROM message_outbox WHERE status='queued' AND next_attempt_at<=now() ORDER BY id LIMIT 20`) as Message[]) {
    const r: Outcome = m.secret && Date.now() - +m.created_at > CODE_LIFE ? { ok: false, error: 'The code expired before it could be sent' }
      : await send(m).catch(e => ({ ok: false, retry: true, error: e?.name === 'TimeoutError' ? 'The provider took too long' : 'Could not reach the provider' }));
    const again = !r.ok && r.retry && m.attempts + 1 < MAX;
    // Once a code is out of our hands there is no reason to keep it.
    await pool.query(`UPDATE message_outbox SET status=$2, attempts=attempts+1, error=$3, sent_at=CASE WHEN $2='sent' THEN now() END,
      next_attempt_at=now()+make_interval(secs => $4), body=CASE WHEN secret AND $2<>'queued' THEN 'One-time code, removed after sending.' ELSE body END WHERE id=$1`,
      [m.id, r.ok ? 'sent' : again ? 'queued' : 'failed', r.error ?? null, 10 * 2 ** m.attempts]);
  }
}
