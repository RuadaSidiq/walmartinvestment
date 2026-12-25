// Investment calculation engine. Pure functions; integers in, integers out (BigInt inside).
// Every period amount is rounded down and the remainder lands on the last line, so the
// schedule always adds up to the projected total exactly.
export type Terms = {
  method: 'fixed' | 'percentage' | 'simple' | 'compound';
  rate_bps: number; fixed_return: number;
  duration_value: number; duration_unit: 'days' | 'months';
  frequency: 'monthly' | 'quarterly' | 'annual' | 'maturity';
  start_date?: string | null; maturity_date?: string | null;
};
export type Line = { seq: number; period_start: string; due_date: string; return_amount: number; principal_amount: number };
const DAY = 86400000;
const ms = (d: string) => Date.parse(d + 'T00:00:00Z');
export const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => isoDay(ms(d) + n * DAY);
export const daysBetween = (a: string, b: string) => Math.round((ms(b) - ms(a)) / DAY);
export function addMonths(d: string, n: number) {
  const x = new Date(ms(d)), day = x.getUTCDate();
  const t = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return isoDay(t.getTime());
}
const divRound = (a: bigint, b: bigint) => (a + b / 2n) / b; // half up; inputs are non-negative

/** Total projected return for a principal in minor units. `days` overrides the term when the product has a fixed maturity date. */
export function totalReturn(principal: number, t: Terms, days?: number): number {
  const P = BigInt(principal), r = BigInt(t.rate_bps);
  const byDays = days !== undefined || t.duration_unit === 'days';
  const n = BigInt(days ?? t.duration_value), perYear = byDays ? 365n : 12n;
  switch (t.method) {
    case 'fixed': return t.fixed_return;
    case 'percentage': return Number(divRound(P * r, 10000n));          // flat, for the whole term
    case 'simple': return Number(divRound(P * r * n, 10000n * perYear)); // annual rate
    case 'compound': {                                                    // annual rate, compounded monthly (daily for day terms)
      const den = 10000n * perYear;
      return Number(divRound(P * (den + r) ** n, den ** n) - P);
    }
  }
}
export function buildSchedule(principal: number, t: Terms, investedOn: string) {
  const start = t.start_date && t.start_date > investedOn ? t.start_date : investedOn;
  const end = t.maturity_date ?? (t.duration_unit === 'days' ? addDays(start, t.duration_value) : addMonths(start, t.duration_value));
  const term = daysBetween(start, end);
  if (term <= 0) throw new Error('maturity must be after the start date');
  const total = totalReturn(principal, t, t.maturity_date ? term : undefined);
  const step = { monthly: 1, quarterly: 3, annual: 12, maturity: 0 }[t.frequency];
  const dues: string[] = [];
  if (step) for (let i = step; addMonths(start, i) < end; i += step) dues.push(addMonths(start, i));
  dues.push(end);
  const lines: Line[] = []; let from = start, used = 0;
  dues.forEach((due, i) => {
    const last = i === dues.length - 1;
    // Whole-month terms split evenly by month; anything else by days.
    const monthly = step && t.duration_unit === 'months' && !t.maturity_date;
    const cum = last ? total : monthly
      ? Number(BigInt(total) * BigInt(step * (i + 1)) / BigInt(t.duration_value))
      : Number(BigInt(total) * BigInt(daysBetween(start, due)) / BigInt(term));
    lines.push({ seq: i + 1, period_start: from, due_date: due, return_amount: cum - used, principal_amount: last ? principal : 0 });
    from = due; used = cum;
  });
  return { start, end, total, maturityValue: principal + total, lines };
}
/** Return earned up to `today`, straight-line inside the current period. */
export function accruedTo(lines: Line[], today: string) {
  let sum = 0;
  for (const l of lines) {
    if (l.due_date <= today) sum += l.return_amount;
    else if (l.period_start < today)
      sum += Number(BigInt(l.return_amount) * BigInt(daysBetween(l.period_start, today)) / BigInt(daysBetween(l.period_start, l.due_date)));
  }
  return sum;
}
