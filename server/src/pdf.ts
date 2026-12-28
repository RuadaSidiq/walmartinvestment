import PDFDocument from 'pdfkit';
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
const longDay = (v: string) => new Date(v.length === 10 ? v + 'T00:00:00Z' : v).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
/** One page. It says where the payment has really got to: a payment nobody has confirmed is never called paid. */
export function receiptPdf(res: Response, t: any, u: any, help: string) {
  const d = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `Receipt ${t.reference}` } }), W = d.page.width, X = 56, R = W - 56, me = `${u.first_name} ${u.last_name}`, out = t.direction === 'out', bank = t.type === 'transfer_bank' || t.toBank;
  res.setHeader('Content-Type', 'application/pdf'); res.setHeader('Content-Disposition', `attachment; filename="${t.reference}.pdf"`); d.pipe(res);
  const [state, tone, tint] = ({ completed: ['Completed', GREEN, '#E3EDE6'], pending: ['Processing', '#7A4B00', '#FBF0DA'], failed: ['Not completed', '#8C2B20', '#F8E4E1'] } as Record<string, [string, string, string]>)[t.status] ?? [t.status, INK, '#EEE'];
  const say = (s: string, x: number, y: number, o: any = {}) => d.text(latin(s), x, y, { lineBreak: false, ...o });
  d.rect(0, 0, W, 96).fill(GREEN);
  d.save().translate(X, 32).lineWidth(3.2).lineCap('round').strokeColor('#fff').path('M4 23C9 11 12 8 16 8s7 3 12 15').stroke().path('M10.5 24c2.5-5.5 3.5-7.5 5.5-7.5s3 2 5.5 7.5').stroke().restore();
  d.fillColor('#fff').font('Helvetica-Bold').fontSize(20); say(BRAND, X + 40, 40); d.font('Helvetica').fontSize(12); say('Receipt', X, 43, { width: R - X, align: 'right', lineBreak: true });
  d.fillColor(MUTE).fontSize(11); say(KINDS[t.type] ?? t.type.replace(/_/g, ' '), X, 134);
  d.fillColor(INK).font('Helvetica-Bold').fontSize(38); say(fmt(t.amount), X, 152);
  d.fontSize(11); const pw = d.widthOfString(state) + 28; d.roundedRect(R - pw, 154, pw, 28, 14).fill(tint); d.fillColor(tone); say(state, R - pw + 14, 163);
  let y = 218;
  const note = t.status === 'failed' ? `${t.failureReason ?? 'This payment did not go through'}.${out ? ' The money and fee went back to the wallet.' : ''}` : t.status !== 'pending' ? '' : bank && out ? `Not paid yet. It can take up to 7 business days to arrive${t.expectedBy ? ', by ' + longDay(t.expectedBy) : ''}.` : 'Not paid yet. We are waiting for confirmation.';
  if (note) { d.roundedRect(X, y, R - X, 42, 10).fill(tint); d.fillColor(tone).font('Helvetica').fontSize(11); say(note, X + 16, y + 15, { width: R - X - 32, height: 14, ellipsis: true, lineBreak: true }); y += 66; }
  const list = (title: string, items: [string, string | undefined | false][]) => {
    d.fillColor(GREEN).font('Helvetica-Bold').fontSize(12); say(title, X, y); y += 22;
    for (const [k, v] of items) if (v) { d.moveTo(X, y).lineTo(R, y).lineWidth(.7).strokeColor('#E1E7E3').stroke(); d.font('Helvetica').fontSize(10.5).fillColor(MUTE); say(k, X, y + 9); d.fillColor(INK); say(v, X + 170, y + 9, { width: R - X - 170, height: 13, ellipsis: true, align: 'right', lineBreak: true }); y += 30; }
    y += 18;
  };
  list('Payment', [['Amount', fmt(t.amount)], ['Fee', t.fee ? fmt(t.fee) : 'Free'], [out ? 'Total taken from wallet' : 'Total', fmt(out ? t.amount + t.fee : t.type === 'deposit' ? t.amount - t.fee : t.amount)], ['Started', stamp(t.createdAt)], ['Completed', t.status === 'completed' && t.completedAt && stamp(t.completedAt)], ['Reference', t.reference], ['Note', t.note]]);
  const other = t.title || t.description;
  list(out ? 'From and to' : 'Details', [['From', out ? `${me}, ${u.account_number}` : other], ['To', out ? other : `${me}, ${u.account_number}`], ['Bank', bank ? t.institution : undefined], ['Provider', bank ? undefined : t.institution], ['Routing number', t.routing], ['Account number', out && t.account && (t.type === 'transfer_internal' ? t.account : 'ending ' + String(t.account).slice(-4))]]);
  d.fillColor(MUTE).font('Helvetica').fontSize(9); say(`This receipt shows the payment as it was on ${stamp(new Date())}.${help ? ` Questions? ${help}` : ''}`, X, d.page.height - 52);
  d.end();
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
