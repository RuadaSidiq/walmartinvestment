let symbol = '$';
export const setSymbol = (s: string) => { symbol = s; };
export const money = (n: number) => `${n < 0 ? '-' : ''}${symbol}${(Math.abs(n) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const short = (n: number) => Math.abs(n) < 1_000_000 ? money(n) : `${n < 0 ? '-' : ''}${symbol}${(Math.abs(n) / 100).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 2 })}`;
export const num = (n: number) => n.toLocaleString('en-US');
export const pct = (bps: number) => `${(bps / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
const utc = (d: string) => new Date(d.length === 10 ? d + 'T00:00:00Z' : d);
export const day = (d?: string | null) => d ? utc(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...(d.length === 10 && { timeZone: 'UTC' }) }) : 'Not set';
export const time = (d?: string | null) => d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Not yet';
export const nice = (s: string) => { const x = s.replace(/[_.]/g, ' '); return x[0].toUpperCase() + x.slice(1); };
/** "1,234.50" → 123450. Null when it is not a clean amount. */
export function cents(s: string) { const m = s.replace(/[,\s]/g, '').match(/^(\d{1,11})(?:\.(\d{1,2}))?$/); return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null; }
export const uncents = (n: number) => (n / 100).toFixed(n % 100 ? 2 : 0);
export const TX: Record<string, string> = { deposit: 'Deposit', withdrawal: 'Withdrawal', transfer_internal: 'Transfer', transfer_momo: 'Mobile money', transfer_bank: 'Bank transfer', treasury_credit: 'Funds', treasury_debit: 'Adjustment', investment: 'Investment', investment_refund: 'Investment refund', investment_exit: 'Early withdrawal', payout: 'Payout', pool_funding: 'Returns funding', opening: 'Opening treasury', treasury_topup: 'Treasury top-up' };
export const FREQ: Record<string, string> = { monthly: 'Monthly', quarterly: 'Quarterly', annual: 'Yearly', maturity: 'At maturity' };
export const METHOD: Record<string, string> = { fixed: 'Fixed amount', percentage: 'Flat percentage', simple: 'Simple interest', compound: 'Compound interest' };
export const TYPE: Record<string, string> = { fixed_term: 'Fixed term', monthly_plan: 'Monthly plan', short_term: 'Short term', long_term: 'Long term', project: 'Project', other: 'Other' };
export const rate = (p: any) => p.method === 'fixed' ? money(p.fixed_return) : pct(p.rate_bps);
export const rateNote = (p: any) => p.method === 'fixed' ? 'projected, total' : p.method === 'percentage' ? 'projected, whole term' : 'projected, per year';
export const term = (p: any) => p.maturity_date && !p.principal ? `Until ${day(p.maturity_date)}` : `${p.duration_value} ${p.duration_value === 1 ? p.duration_unit.slice(0, -1) : p.duration_unit}`;
/** US numbers read the usual way. Others are left as given. */
export const tel = (p?: string | null) => { const m = p?.match(/^\+1(\d{3})(\d{3})(\d{4})$/); return m ? `(${m[1]}) ${m[2]}-${m[3]}` : p ?? ''; };
