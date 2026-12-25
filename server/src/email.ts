import { many, pool, type Db } from './db.ts';
import { config } from './config.ts';
import { BRAND } from './brand.ts';
import { getSetting } from './settings.ts';
export const emailLive = !!config.resendKey;
/** Reserved domains (all sample accounts use one) can never receive mail, so they are always held. */
export const deliverable = (to: string) => emailLive && !!to && !/(\.(example|test|invalid|localhost)|@example\.(com|net|org))$/i.test(to);
/** What a notice shows besides its words. `dir` colours the amount; `fail` strikes it through. */
export type Meta = { dir?: 'in' | 'out' | 'fail'; lead?: string; amount?: string; person?: string; personId?: string; photo?: string; note?: string; rows?: [string, string][]; link?: string; button?: string };
type Message = { id: string; recipient: string; subject: string; body: string; send_key: string; attempts: number; secret: boolean; created_at: Date; meta: Meta; reply_to: string | null };
/** Chosen by administrators in Settings, and read when a message leaves, so a change applies at once. */
export type Look = { sender: string; footer: string; support: { email: string; phone: string } };
export const look = async (c: Db = pool): Promise<Look> => { const s = await getSetting('support', c), m = await getSetting('emails', c); return { sender: m.senderName, footer: m.footer, support: s }; };
type Outcome = { ok: boolean; retry?: boolean; error?: string };
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const GREEN = '#123B2A', LIME = '#C8F169', INK = '#202B25', MUTE = '#5B6B62', LINE = '#E3E8E4';
/** A note is typed by another person, so one that holds anything like a link stays in the app. */
const safeNote = (s?: string) => s && !/[@/\\]|\w[.:]\w|www/i.test(s) ? s : '';
const url = (m: Pick<Message, 'meta'>) => config.origin + (m.meta?.link ?? '');
type Shown = Pick<Message, 'subject' | 'body'> & Partial<Message>;
export function text(m: Shown, l: Look) {
  const x = m.meta ?? {}, note = safeNote(x.note);
  return [m.subject, m.body, note && `"${note}"`, x.rows?.map(([k, v]) => `${k}: ${v}`).join('\n'), m.secret ? '' : `${x.button ?? 'Open ' + BRAND}: ${url({ meta: x })}`, [l.footer, l.support.email && `Help: ${l.support.email}`].filter(Boolean).join('\n')].filter(Boolean).join('\n\n');
}
// Tables and inline styles, because that is all many mail apps understand.
export function html(m: Shown, l: Look) {
  const x = m.meta ?? {}, note = safeNote(x.note), code = m.secret && m.body.match(/\b\d{6}\b/)?.[0], initials = (x.person ?? '').split(/\s+/).filter(Boolean).map(w => w[0]).filter((_, i, a) => !i || i === a.length - 1).join('').toUpperCase();
  const face = x.photo?.startsWith('/api/media/') ? `<img src="${esc(config.origin + x.photo)}" width="72" height="72" alt="" style="display:block;margin:0 auto 14px;border-radius:36px">`
    : x.person ? `<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin:0 auto 14px"><tr><td width="72" height="72" align="center" valign="middle" bgcolor="${LIME}" style="width:72px;height:72px;border-radius:36px;font-size:26px;font-weight:bold;color:${GREEN}">${esc(initials)}</td></tr></table>` : '';
  const amount = x.amount ? `<p style="margin:0 0 6px;font-size:16px;color:${MUTE}">${esc(x.lead ?? m.subject)}</p>
<p style="margin:0 0 14px;font-size:44px;line-height:1.1;font-weight:bold;letter-spacing:-1px;color:${x.dir === 'in' ? '#1C6B43' : INK}${x.dir === 'fail' ? ';text-decoration:line-through' : ''}">${x.dir === 'in' ? '+' : ''}${esc(x.amount)}</p>` : `<h1 style="margin:0 0 10px;font-size:23px;line-height:1.3;color:${INK}">${esc(m.subject)}</h1>`;
  const rows = x.rows?.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0 0;border-top:1px solid ${LINE}">${x.rows.map(([k, v]) => `<tr><td align="left" style="padding:12px 0;border-bottom:1px solid ${LINE};font-size:14px;color:${MUTE}">${esc(k)}</td><td align="right" style="padding:12px 0;border-bottom:1px solid ${LINE};font-size:14px;font-weight:bold;color:${INK}">${esc(v)}</td></tr>`).join('')}</table>` : '';
  const align = x.amount || code ? 'center' : 'left', help = [l.support.email && `<a href="mailto:${esc(l.support.email)}" style="color:${GREEN}">${esc(l.support.email)}</a>`, l.support.phone && esc(l.support.phone)].filter(Boolean).join(' or ');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><title>${esc(m.subject)}</title></head>
<body style="margin:0;padding:0;background:#EEF2EE;color:${INK};font:16px/1.55 Arial,Helvetica,sans-serif"><div style="display:none;max-height:0;overflow:hidden">${esc(code ? 'It expires in 15 minutes.' : m.body)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#EEF2EE"><tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px">
<tr><td bgcolor="${GREEN}" style="background:${GREEN};border-radius:16px 16px 0 0;padding:18px 26px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td><img src="${esc(config.origin)}/icons/icon-192.png" width="34" height="34" alt="" style="display:block;border-radius:9px"></td><td style="padding-left:11px;font-size:19px;font-weight:bold;color:#ffffff">${esc(BRAND)}</td></tr></table></td></tr>
<tr><td bgcolor="#ffffff" align="${align}" style="background:#ffffff;border-radius:0 0 16px 16px;padding:32px 26px 28px">${face}${amount}
${code ? `<p style="margin:0 0 14px">Enter this in the app:</p><p style="margin:0 0 14px;padding:16px;background:#EEF2EE;border-radius:12px;font-size:36px;font-weight:bold;letter-spacing:8px;color:${GREEN}">${code}</p><p style="margin:0;font-size:14px;color:${MUTE}">It expires in 15 minutes. Do not share it with anyone, our team included.</p>` : `<p style="margin:0;white-space:pre-line">${esc(m.body)}</p>`}
${note ? `<p style="margin:16px 0 0;padding:12px 16px;background:#EEF2EE;border-radius:12px;font-size:15px">&ldquo;${esc(note)}&rdquo;</p>` : ''}${rows}
${m.secret ? '' : `<table role="presentation" align="${align}" cellpadding="0" cellspacing="0" style="margin:24px ${align === 'center' ? 'auto' : '0'} 0"><tr><td bgcolor="${GREEN}" style="border-radius:12px"><a href="${esc(url({ meta: x }))}" style="display:inline-block;padding:14px 28px;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none">${esc(x.button ?? 'Open ' + BRAND)}</a></td></tr></table>`}</td></tr>
<tr><td align="center" style="padding:20px 20px 0;font-size:13px;line-height:1.6;color:${MUTE}">${help ? `Need help? ${help}<br>` : ''}${esc(l.footer)}</td></tr></table></td></tr></table></body></html>`;
}
export async function sendWithResend(m: Message, l: Look): Promise<Outcome> {
  const address = config.emailFrom.match(/<(.+)>/)?.[1] ?? config.emailFrom, reply = m.reply_to ?? l.support.email;
  const res = await fetch('https://api.resend.com/emails', { method: 'POST', signal: AbortSignal.timeout(10_000),
    headers: { authorization: `Bearer ${config.resendKey}`, 'content-type': 'application/json', 'idempotency-key': m.send_key },
    body: JSON.stringify({ from: `${l.sender} <${address}>`, to: [m.recipient], subject: m.subject, text: text(m, l), html: html(m, l), ...(reply ? { reply_to: reply } : {}) }) });
  if (res.ok) return { ok: true };
  const e = await res.json().catch(() => null) as any;
  return { ok: false, retry: [408, 409, 429].includes(res.status) || res.status >= 500, error: String(e?.message ?? `Provider answered ${res.status}`).slice(0, 300) };
}
const CODE_LIFE = 15 * 60_000, MAX = 6;
/** Sends what is queued. The caller holds a lock; the provider also drops repeats of the same send_key. */
export async function deliverEmails(send: (m: Message, l: Look) => Promise<Outcome> = sendWithResend) {
  const list = await many(pool, `SELECT * FROM message_outbox WHERE status='queued' AND next_attempt_at<=now() ORDER BY id LIMIT 20`) as Message[];
  if (!list.length) return;
  const l = await look();
  for (const m of list) {
    const r: Outcome = m.secret && Date.now() - +m.created_at > CODE_LIFE ? { ok: false, error: 'The code expired before it could be sent' }
      : await send(m, l).catch(e => ({ ok: false, retry: true, error: e?.name === 'TimeoutError' ? 'The provider took too long' : 'Could not reach the provider' }));
    const again = !r.ok && r.retry && m.attempts + 1 < MAX;
    // Once a code is out of our hands there is no reason to keep it.
    await pool.query(`UPDATE message_outbox SET status=$2, attempts=attempts+1, error=$3, sent_at=CASE WHEN $2='sent' THEN now() END,
      next_attempt_at=now()+make_interval(secs => $4), body=CASE WHEN secret AND $2<>'queued' THEN 'One-time code, removed after sending.' ELSE body END WHERE id=$1`,
      [m.id, r.ok ? 'sent' : again ? 'queued' : 'failed', r.error ?? null, 10 * 2 ** m.attempts]);
  }
}
