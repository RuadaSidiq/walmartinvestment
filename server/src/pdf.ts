import PDFDocument from 'pdfkit';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Response } from 'express';
import { BRAND } from './brand.ts';
import { fmt } from './money.ts';
const INK = '#202B25', GREEN = '#123B2A', MUTE = '#66736B';
function start(res: Response, file: string, title: string, layout: 'portrait' | 'landscape' = 'portrait') {
  const d = new PDFDocument({ size: 'A4', margin: 40, layout, info: { Title: title } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
  d.pipe(res);
  const head = () => {
    d.rect(0, 0, d.page.width, 64).fill(GREEN);
    d.fillColor('#fff').font('Helvetica-Bold').fontSize(18).text(BRAND, 40, 22, { lineBreak: false });
    d.fillColor(INK).font('Helvetica'); d.x = 40; d.y = 84;
  };
  d.on('pageAdded', head); head();
  d.font('Helvetica-Bold').fontSize(16).text(title).moveDown(0.4).font('Helvetica');
  return d;
}
const stamp = (v: any) => new Date(v).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
const rows = (d: PDFKit.PDFDocument, list: [string, string][]) => { for (const [k, v] of list) { const y = d.y; d.fontSize(10).fillColor(MUTE).text(k, 40, y, { width: 150 }); d.fillColor(INK).text(v, 200, y, { width: 340 }); d.moveDown(0.5); } };
const KINDS: Record<string, string> = { transfer_internal: 'Transfer', transfer_bank: 'Bank transfer', transfer_momo: 'Mobile money transfer', withdrawal: 'Withdrawal', deposit: 'Deposit', payout: 'Investment payout' };
const when = (v: any) => new Date(v).toLocaleString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' UTC';
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' '), TENS = '  twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const small = (n: number): string => n >= 100 ? `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ' ' + small(n % 100) : ''}` : n < 20 ? ONES[n]! : TENS[Math.floor(n / 10)] + (n % 10 ? '-' + ONES[n % 10] : '');
/** 125000 is "One thousand two hundred fifty dollars and 00/100", as on a check. */
export function inWords(cents: number) {
  let n = Math.floor(cents / 100), out: string[] = []; const one = n === 1;
  for (const [size, name] of [[1e12, ' trillion'], [1e9, ' billion'], [1e6, ' million'], [1e3, ' thousand'], [1, '']] as const) { const k = Math.floor(n / size); n %= size; if (k) out.push(small(k) + name); }
  const s = out.join(' ') || 'zero'; return `${s[0]!.toUpperCase()}${s.slice(1)} dollar${one ? '' : 's'} and ${String(cents % 100).padStart(2, '0')}/100`;
}
// Beside the source here, beside the one bundled file on Vercel.
const FONTS = ['../fonts', './server/fonts'].map(p => fileURLToPath(new URL(p, import.meta.url))).find(p => existsSync(p))!, LINE = '#DDE5E0', PALE = '#F3F7F4', WARN = '#8A5A00', BAD = '#9B2C20';
/** One page. It says where the payment has really got to: a payment nobody has confirmed is never called paid. */
export function receiptPdf(res: Response, t: any, u: any, help: string) {
  const d = new PDFDocument({ size: 'LETTER', margin: 0, info: { Title: `Receipt ${t.reference}`, Author: BRAND } }), W = d.page.width, H = d.page.height, X = 54, R = W - X, FULL = R - X;
  res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="${t.reference}.pdf"`); d.pipe(res);
  for (const [k, f] of [['r', 'Regular'], ['s', 'SemiBold'], ['b', 'Bold']] as const) d.registerFont(k, join(FONTS, `Manrope-${f}.ttf`));
  const me = `${u.first_name} ${u.last_name}`, out = t.direction === 'out', bank = !!t.toBank, done = t.status === 'completed', failed = t.status === 'failed', wait = !done && !failed;
  const tone = done ? GREEN : failed ? BAD : WARN, tint = done ? '#E3EDE6' : failed ? '#F9E9E6' : '#FBF1DD', state = done ? (bank ? 'Paid' : 'Completed') : failed ? 'Not completed' : 'Processing';
  const say = (s: string, x: number, y: number, font: string, size: number, color = INK, o: any = {}) => d.font(font).fontSize(size).fillColor(color).text(s, x, y, { lineBreak: false, ...o });
  const fit = (s: string, x: number, y: number, w: number, font: string, size: number, color = INK, o: any = {}) => say(s, x, y, font, size, color, { width: w, height: size * 1.3, ellipsis: true, lineBreak: true, ...o });
  const rule = (y: number, x = X, to = R, c = LINE, w = .7) => d.moveTo(x, y).lineTo(to, y).lineWidth(w).strokeColor(c).stroke();
  const mark = (x: number, y: number, k: number, c: string, o = 1) => d.save().translate(x, y).scale(k).lineWidth(3.2).lineCap('round').strokeColor(c, o).path('M4 23C9 11 12 8 16 8s7 3 12 15').stroke().path('M10.5 24c2.5-5.5 3.5-7.5 5.5-7.5s3 2 5.5 7.5').stroke().restore();

  // Letterhead
  d.rect(0, 0, W, 8).fill(GREEN);
  mark(X - 4, 36, 1.15, GREEN); say(BRAND, X + 38, 41, 'b', 20, GREEN);
  fit('Transaction receipt', X, 38, FULL, 's', 14, INK, { align: 'right' }); fit(`No. ${t.reference}`, X, 58, FULL, 'r', 9, MUTE, { align: 'right' });
  rule(88);

  // What it was for, and where it has got to
  d.save().roundedRect(X, 108, FULL, 122, 12).clip(); d.rect(X, 108, FULL, 122).fill(GREEN);
  for (let i = 0; i < 9; i++) d.circle(R - 30, 250, 60 + i * 17).lineWidth(.8).strokeColor('#fff', .09).stroke();
  d.restore();
  say(KINDS[t.type] ?? t.type.replace(/_/g, ' '), X + 24, 128, 's', 10.5, '#C9D8CF'); say(fmt(t.amount), X + 24, 146, 'b', 34, '#fff'); fit(inWords(t.amount), X + 24, 199, FULL - 48, 'r', 9.5, '#C9D8CF');
  d.font('s').fontSize(10.5); const pw = d.widthOfString(state) + 38; d.roundedRect(R - 24 - pw, 127, pw, 26, 13).fill('#fff'); d.circle(R - 24 - pw + 15, 140, 3.5).fill(tone); say(state, R - 24 - pw + 25, 133, 's', 10.5, tone);

  // Steps, only those that really happened are filled in
  const steps: [string, string, boolean][] = [['Initiated', when(t.createdAt), true], bank || wait ? ['Processing', wait ? 'In progress' : failed ? 'Stopped' : 'Done', true] : ['Approved', 'With the account PIN', out], failed ? ['Returned', t.completedAt ? when(t.completedAt) : '', true] : [bank ? 'Paid' : 'Completed', done && t.completedAt ? when(t.completedAt) : bank ? 'Up to 7 business days' : 'Waiting for confirmation', done]];
  const shown = steps.filter(s => s[2] || s === steps[2]), cw = FULL / shown.length; let y = 254;
  shown.forEach(([name, at, on], i) => {
    const x = X + 7 + i * cw, c = i === shown.length - 1 && failed ? BAD : GREEN;
    if (i < shown.length - 1) d.moveTo(x + 12, y + 7).lineTo(x + cw - 12, y + 7).lineWidth(1.4).strokeColor(shown[i + 1]![2] ? GREEN : LINE).stroke();
    if (at === 'In progress') { d.circle(x, y + 7, 6.3).lineWidth(1.4).strokeColor(GREEN).stroke(); d.circle(x, y + 7, 3).fill(GREEN); }
    else if (on) { d.circle(x, y + 7, 7).fill(c); d.lineWidth(1.5).lineCap('round').lineJoin('round').strokeColor('#fff'); if (c === BAD) d.moveTo(x - 2.4, y + 4.6).lineTo(x + 2.4, y + 9.4).moveTo(x + 2.4, y + 4.6).lineTo(x - 2.4, y + 9.4).stroke(); else d.moveTo(x - 3, y + 7.2).lineTo(x - .8, y + 9.4).lineTo(x + 3.2, y + 4.8).stroke(); }
    else d.circle(x, y + 7, 6.3).lineWidth(1.4).strokeColor('#B4C1B9').stroke();
    fit(name, x - 7, y + 21, cw - 8, 's', 10, on ? INK : MUTE); fit(at, x - 7, y + 36, cw - 8, 'r', 8, MUTE);
  });
  y += 66;
  const note = failed ? `${t.failureReason ?? 'This payment did not go through'}.${out ? ' The amount and the fee were returned to the wallet.' : ''}` : !wait ? '' : bank && out ? 'Initiated, not paid yet. Transfers to other banks can take up to 7 business days to arrive.' : 'This payment is waiting for confirmation and is not paid yet.';
  if (note) { d.roundedRect(X, y, FULL, 30, 7).fill(tint); fit(note, X + 14, y + 9.5, FULL - 28, 's', 8.8, tone); y += 46; }

  // Who paid whom
  const other = t.title || t.description || '', mine: [string, string | undefined][] = [['Account', u.account_number], ['Held with', BRAND]];
  const theirs: [string, string | undefined][] = bank || t.type === 'deposit' ? [['Bank', t.institution], ['Routing number', t.routing], ['Account', t.account && 'Ending ' + String(t.account).slice(-4)]] : t.type === 'transfer_internal' ? [['Account', t.account], ['Held with', BRAND]] : [['Held with', BRAND]];
  const half = (FULL - 16) / 2, party = (label: string, name: string, list: [string, string | undefined][], x: number) => {
    d.roundedRect(x, y, half, 112, 10).fill(PALE); say(label, x + 16, y + 14, 's', 8.5, MUTE); fit(name, x + 16, y + 28, half - 32, 'b', 13);
    let k = y + 54; for (const [a, b] of list) if (b) { say(a, x + 16, k, 'r', 9, MUTE); fit(b, x + 92, k, half - 108, 's', 9, INK, { align: 'right' }); k += 17; }
  };
  party('From', out ? me : other, out ? mine : theirs, X); party('To', out ? other : me, out ? theirs : mine, X + half + 16); y += 134;

  // Details on the left, money on the right
  const right = X + half + 16;
  say('Details', X, y, 'b', 11.5, GREEN); say('Amount', right, y, 'b', 11.5, GREEN); y += 20; let l = y, m = y;
  for (const [k, v] of [['Reference', t.reference], ['Started', when(t.createdAt)], ['Completed', done && t.completedAt ? when(t.completedAt) : ''], ['Bank confirmation', t.confirmation], ['Currency', 'US dollar (USD)'], ['Note', t.note]] as [string, string | undefined][]) if (v) { rule(l, X, X + half); say(k, X, l + 7, 'r', 9, MUTE); fit(v, X + 88, l + 7, half - 88, 's', 9, INK, { align: 'right' }); l += 26; }
  rule(l, X, X + half);
  const total = out ? t.amount + t.fee : t.type === 'deposit' ? t.amount - t.fee : t.amount;
  for (const [k, v] of [[out ? 'Amount sent' : 'Amount', fmt(t.amount)], ['Fee', t.fee ? (out ? '' : '-') + fmt(t.fee) : 'Free']] as const) { rule(m, right, R); say(k, right, m + 7, 'r', 9, MUTE); fit(v, right + 90, m + 7, half - 90, 's', 9, INK, { align: 'right' }); m += 26; }
  d.roundedRect(right, m, half, 40, 8).fill(GREEN); say(failed ? 'Total returned' : out ? 'Total from wallet' : 'Total received', right + 14, m + 13.5, 's', 10, '#fff'); fit(fmt(total), right + 110, m + 11, half - 124, 'b', 14, '#fff', { align: 'right' });

  // Footer
  mark(W / 2 - 150, H - 330, 9.4, GREEN, .025);
  rule(H - 74); fit(`Issued by ${BRAND} on ${when(new Date())}. This shows the payment as it was at that time.`, X, H - 62, FULL, 'r', 8, MUTE); fit(help ? `Questions about this payment? Write to ${help} and give the reference ${t.reference}.` : `Give the reference ${t.reference} if you contact us about this payment.`, X, H - 48, FULL, 'r', 8, MUTE);
  d.rect(0, H - 8, W, 8).fill(GREEN); d.end();
}
export function statementPdf(res: Response, i: any, name: string) {
  const d = start(res, `${i.reference}-statement.pdf`, 'Investment return statement');
  rows(d, [['Customer', name], ['Investment', `${i.product} (terms v${i.version})`], ['Reference', i.reference], ['Status', i.status.replace('_', ' ')], ['Principal', fmt(i.principal)], ['Projected return', fmt(i.projected_return)], ['Accrued to date', fmt(i.accrued_return)], ['Paid to date', fmt(i.paid_return)]]);
  table(d, [['due_date', 'Due'], ['return_amount', 'Return', 'money'], ['principal_amount', 'Principal', 'money'], ['status', 'Status']], i.schedule);
  d.moveDown(1).fontSize(9).fillColor(MUTE).text('Projected returns are illustrations, not promises.', 40);
  d.end();
}
export type Col = [key: string, label: string, type?: 'money' | 'date' | 'text'];
export const cell = (v: any, t?: string) => v == null ? '' : t === 'money' ? fmt(Number(v)) : t === 'date' ? new Date(v).toISOString().slice(0, 10) : String(v);
// Core PDF fonts are Latin-1 only; keep anything else from breaking the layout.
export const latin = (s: string) => s.replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
function table(d: PDFKit.PDFDocument, cols: Col[], data: any[]) {
  const w = (d.page.width - 80) / cols.length;
  const line = (vals: string[], bold: boolean) => {
    if (d.y > d.page.height - 60) d.addPage();
    const y = d.y; d.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor(bold ? GREEN : INK);
    vals.forEach((v, i) => d.text(latin(v), 40 + i * w, y, { width: w - 6, height: 10, ellipsis: true, align: cols[i][2] === 'money' ? 'right' : 'left' }));
    d.x = 40; d.y = y + 15;
  };
  d.moveDown(0.8); line(cols.map(c => c[1]), true);
  for (const r of data) line(cols.map(c => cell(r[c[0]], c[2])), false);
}
export function reportPdf(res: Response, file: string, title: string, sub: string, cols: Col[], data: any[], totals: [string, string][]) {
  const d = start(res, file, title, 'landscape');
  d.fontSize(9).fillColor(MUTE).text(sub); d.moveDown(0.5);
  rows(d, totals); table(d, cols, data); d.end();
}
