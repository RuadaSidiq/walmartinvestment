import PDFDocument from 'pdfkit';
import type { Response } from 'express';
import { BRAND } from './brand.ts';
import { fmt } from './money.ts';
const INK = '#202B25', GREEN = '#123B2A', LIME = '#C8F169', MUTE = '#66736B';
function start(res: Response, file: string, title: string, notice: string, layout: 'portrait' | 'landscape' = 'portrait') {
  const d = new PDFDocument({ size: 'A4', margin: 40, layout, info: { Title: notice ? `${title} (${notice})` : title } });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${file}"`);
  d.pipe(res);
  const head = () => {
    d.rect(0, 0, d.page.width, 64).fill(GREEN);
    d.fillColor('#fff').font('Helvetica-Bold').fontSize(18).text(BRAND, 40, 22, { lineBreak: false });
    d.fillColor(LIME).fontSize(10).text(notice, 40, 27, { width: d.page.width - 80, align: 'right', lineBreak: false });
    d.fillColor(INK).font('Helvetica'); d.x = 40; d.y = 84;
  };
  d.on('pageAdded', head); head();
  d.font('Helvetica-Bold').fontSize(16).text(title).moveDown(0.4).font('Helvetica');
  return d;
}
const stamp = (v: any) => new Date(v).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
const rows = (d: PDFKit.PDFDocument, list: [string, string][]) => { for (const [k, v] of list) { const y = d.y; d.fontSize(10).fillColor(MUTE).text(k, 40, y, { width: 150 }); d.fillColor(INK).text(v, 200, y, { width: 340 }); d.moveDown(0.5); } };
export function receiptPdf(res: Response, t: any, u: any, notice: string) {
  const d = start(res, `${t.reference}.pdf`, 'Transaction receipt', notice);
  d.fontSize(28).fillColor(GREEN).text(`${t.direction === 'in' ? '+' : '-'}${fmt(t.amount)}`).moveDown(0.6);
  rows(d, [['Reference', t.reference], ['Status', t.status], ['Type', t.type.replace(/_/g, ' ')], ['Details', t.title || t.description], ...(t.institution ? [['Institution', t.institution] as [string, string]] : []),
    ['Fee', fmt(t.fee)], ['Account holder', `${u.first_name} ${u.last_name} (${u.account_number})`], ['Date', stamp(t.createdAt)], ...(t.failureReason ? [['Failure reason', t.failureReason] as [string, string]] : [])]);
  if (notice) d.moveDown(1).fontSize(9).fillColor(MUTE).text('No real money moved. This is not proof of payment.', 40);
  d.end();
}
export function statementPdf(res: Response, i: any, name: string, notice: string) {
  const d = start(res, `${i.reference}-statement.pdf`, 'Investment return statement', notice);
  rows(d, [['Customer', name], ['Investment', `${i.product} (terms v${i.version})`], ['Reference', i.reference], ['Status', i.status.replace('_', ' ')], ['Principal', fmt(i.principal)], ['Projected return', fmt(i.projected_return)], ['Accrued to date', fmt(i.accrued_return)], ['Paid to date', fmt(i.paid_return)]]);
  table(d, [['due_date', 'Due'], ['return_amount', 'Return', 'money'], ['principal_amount', 'Principal', 'money'], ['status', 'Status']], i.schedule);
  d.moveDown(1).fontSize(9).fillColor(MUTE).text('Projected returns are illustrations, not promises.', 40);
  d.end();
}
export type Col = [key: string, label: string, type?: 'money' | 'date' | 'text'];
export const cell = (v: any, t?: string) => v == null ? '' : t === 'money' ? fmt(Number(v)) : t === 'date' ? new Date(v).toISOString().slice(0, 10) : String(v);
// Core PDF fonts are Latin-1 only; keep anything else from breaking the layout.
const latin = (s: string) => s.replace(/[^\x20-\x7e\xa0-\xff]/g, '?');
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
export function reportPdf(res: Response, file: string, title: string, sub: string, cols: Col[], data: any[], totals: [string, string][], notice: string) {
  const d = start(res, file, title, notice, 'landscape');
  d.fontSize(9).fillColor(MUTE).text(sub); d.moveDown(0.5);
  rows(d, totals); table(d, cols, data); d.end();
}
