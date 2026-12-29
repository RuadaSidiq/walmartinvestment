import { many, pool, type Db } from './db.ts';
import { config } from './config.ts';
import { BRAND } from './brand.ts';
import { getSetting } from './settings.ts';
export const emailLive = !!config.resendKey;
/** Reserved domains (all sample accounts use one) can never receive mail, so they are always held. */
export const deliverable = (to: string) => emailLive && !!to && !/(\.(example|test|invalid|localhost)|@example\.(com|net|org))$/i.test(to);
/** What a notice shows besides its words. `dir` colours the amount; `fail` strikes it through. */
export type Meta = { dir?: 'in' | 'out' | 'fail'; lead?: string; amount?: string; person?: string; personId?: string; photo?: string; note?: string; rows?: [string, string][]; link?: string; button?: string; /** The first name to greet. */ hi?: string; /** What a code is for. */ intro?: string };
type Message = { id: string; recipient: string; subject: string; body: string; send_key: string; attempts: number; secret: boolean; created_at: Date; meta: Meta; reply_to: string | null };
/** Chosen by administrators in Settings, and read when a message leaves, so a change applies at once. */
export type Look = { sender: string; footer: string; support: { email: string; phone: string } };
export const look = async (c: Db = pool): Promise<Look> => { const s = await getSetting('support', c), m = await getSetting('emails', c); return { sender: m.senderName, footer: m.footer, support: s }; };
type Outcome = { ok: boolean; retry?: boolean; error?: string };
const esc = (s: string) => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const GREEN = '#123B2A', INK = '#202B25', MUTE = '#5B6B62', LINE = '#E3E8E4';
/** A note is typed by another person, so one that holds anything like a link stays in the app. */
const safeNote = (s?: string) => s && !/[@/\\]|\w[.:]\w|www/i.test(s) ? s : '';
const url = (m: Pick<Message, 'meta'>) => config.origin + (m.meta?.link ?? '');
type Shown = Pick<Message, 'subject' | 'body'> & Partial<Message>;
const SAFE = `${BRAND} will never ask for your password, PIN or codes by email or phone.`;
export function text(m: Shown, l: Look) {
  const x = m.meta ?? {}, note = safeNote(x.note);
  return [x.hi && `Hi ${x.hi},`, m.secret && x.intro, m.body, x.amount && `${x.lead ?? 'Amount'}: ${x.amount}`, note && `"${note}"`, x.rows?.map(([k, v]) => `${k}: ${v}`).join('\n'), m.secret ? '' : `${x.button ?? 'Open ' + BRAND}: ${url({ meta: x })}`, x.hi && `Kind regards,\nThe ${BRAND} team`, [l.support.email && `Help: ${l.support.email}`, SAFE, l.footer].filter(Boolean).join('\n')].filter(Boolean).join('\n\n');
}
// Tables and inline styles, because that is all many mail apps understand.
export function html(m: Shown, l: Look) {
  const x = m.meta ?? {}, note = safeNote(x.note), code = m.secret && m.body.match(/\b\d{6}\b/)?.[0], initials = (x.person ?? '').split(/\s+/).filter(Boolean).map(w => w[0]).filter((_, i, a) => !i || i === a.length - 1).join('').toUpperCase();
  const para = (s: string) => s.split(/\n{2,}/).filter(Boolean).map(p => `<p style="margin:0 0 16px;white-space:pre-line">${esc(p)}</p>`).join('');
  const face = x.photo?.startsWith('/api/media/') ? `<img src="${esc(config.origin + x.photo)}" width="60" height="60" alt="" style="display:block;margin:0 auto 12px;border-radius:30px">`
    : x.person ? `<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin:0 auto 12px"><tr><td width="60" height="60" align="center" valign="middle" bgcolor="${GREEN}" style="width:60px;height:60px;border-radius:30px;font-size:21px;font-weight:bold;color:#ffffff">${esc(initials)}</td></tr></table>` : '';
  const rows = x.rows?.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${x.rows.map(([k, v], i) => { const line = i || x.amount ? `border-top:1px solid ${LINE};` : ''; return `<tr><td align="left" valign="top" style="padding:12px 0;${line}font-size:14px;color:${MUTE};white-space:nowrap">${esc(k)}</td><td align="right" valign="top" style="padding:12px 0 12px 16px;${line}font-size:14px;font-weight:bold;color:${INK}">${esc(v)}</td></tr>`; }).join('')}</table>` : '';
  const amount = x.amount ? `<div style="padding:2px 0 20px;text-align:center">${face}<p style="margin:0 0 4px;font-size:14px;color:${MUTE}">${esc(x.lead ?? 'Amount')}</p><p style="margin:0;font-size:36px;line-height:1.15;font-weight:bold;letter-spacing:-.5px;color:${GREEN}${x.dir === 'fail' ? ';text-decoration:line-through' : ''}">${esc(x.amount)}</p>${note ? `<p style="margin:10px 0 0;font-size:15px;color:${INK}">&ldquo;${esc(note)}&rdquo;</p>` : ''}</div>` : note ? `<p style="margin:0 0 12px">&ldquo;${esc(note)}&rdquo;</p>` : '';
  const summary = amount || rows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 24px"><tr><td bgcolor="#F4F8F5" style="background:#F4F8F5;border-radius:14px;padding:22px 22px 10px">${amount}${rows}</td></tr></table>` : '';
  const help = [l.support.email && `<a href="mailto:${esc(l.support.email)}" style="color:${GREEN}">${esc(l.support.email)}</a>`, l.support.phone && esc(l.support.phone)].filter(Boolean).join(' or ');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><title>${esc(m.subject)}</title></head>
<body style="margin:0;padding:0;background:#EEF2EE;color:${INK};font:16px/1.6 -apple-system,'Segoe UI',Roboto,Arial,Helvetica,sans-serif"><div style="display:none;max-height:0;overflow:hidden">${esc(code ? 'It expires in 15 minutes.' : m.body.split('\n')[0]!)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#EEF2EE"><tr><td align="center" style="padding:32px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td bgcolor="${GREEN}" height="6" style="background:${GREEN};border-radius:16px 16px 0 0;height:6px;font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td bgcolor="#ffffff" align="left" style="background:#ffffff;border-radius:0 0 16px 16px;padding:28px 32px 32px">
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 28px"><tr><td><img src="${esc(config.origin)}/icons/icon-192.png" width="36" height="36" alt="" style="display:block;border-radius:9px"></td><td style="padding-left:11px;font-size:20px;font-weight:bold;color:${GREEN}">${esc(BRAND)}</td></tr></table>
<h1 style="margin:0 0 18px;font-size:24px;line-height:1.3;color:${INK}">${esc(m.subject)}</h1>
${x.hi ? `<p style="margin:0 0 16px">Hi ${esc(x.hi)},</p>` : ''}
${code ? `${para(x.intro ?? 'Enter this code to continue.')}<p style="margin:0 0 16px;padding:18px;background:#F4F8F5;border-radius:14px;text-align:center;font-size:34px;font-weight:bold;letter-spacing:8px;color:${GREEN}">${code}</p><p style="margin:0 0 16px">The code expires in 15 minutes. If you did not request it, you can safely ignore this email.</p>` : para(m.body)}
${summary}${m.secret ? '' : `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 26px"><tr><td bgcolor="${GREEN}" style="border-radius:12px"><a href="${esc(url({ meta: x }))}" style="display:inline-block;padding:14px 26px;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none">${esc(x.button ?? 'Open ' + BRAND)}</a></td></tr></table>`}
${x.hi ? `<p style="margin:0">Kind regards,<br>The ${esc(BRAND)} team</p>` : ''}</td></tr>
<tr><td align="center" style="padding:22px 20px 0;font-size:13px;line-height:1.7;color:${MUTE}">${help ? `Need help? Contact us at ${help}.<br>` : ''}${esc(SAFE)}${l.footer ? `<br>${esc(l.footer)}` : ''}</td></tr></table></td></tr></table></body></html>`;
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
