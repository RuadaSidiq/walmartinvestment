import test from 'node:test';
import assert from 'node:assert/strict';
import { accruedTo, addMonths, buildSchedule, totalReturn, type Terms } from '../src/calc.ts';
const t = (o: Partial<Terms>): Terms => ({ method: 'simple', rate_bps: 1200, fixed_return: 0, duration_value: 12, duration_unit: 'months', frequency: 'maturity', ...o });
test('brief example: 5,000 at 12% for 12 months returns 600', () => {
  const s = buildSchedule(500_000, t({}), '2026-01-15');
  assert.equal(s.total, 60_000); assert.equal(s.maturityValue, 560_000); assert.equal(s.end, '2027-01-15'); assert.equal(s.lines.length, 1);
});
test('methods', () => {
  assert.equal(totalReturn(100_000, t({ method: 'fixed', fixed_return: 1234 })), 1234);
  assert.equal(totalReturn(100_000, t({ method: 'percentage', rate_bps: 350, duration_value: 3 })), 3500);
  assert.equal(totalReturn(1_000_000, t({ method: 'compound' })), 126_825); // (1.01)^12
  assert.equal(totalReturn(365_000, t({ duration_unit: 'days', duration_value: 10, rate_bps: 1000 })), 1000);
});
test('schedules always sum to the total', () => {
  for (const frequency of ['monthly', 'quarterly', 'annual', 'maturity'] as const) for (const n of [1, 5, 7, 12, 25, 60]) for (const p of [10_001, 333_333, 99_999_999]) {
    const s = buildSchedule(p, t({ frequency, duration_value: n, rate_bps: 977 }), '2026-01-31');
    assert.equal(s.lines.reduce((a, l) => a + l.return_amount, 0), s.total);
    assert.equal(s.lines.reduce((a, l) => a + l.principal_amount, 0), p);
    assert.ok(s.lines.every((l, i) => l.return_amount >= 0 && l.due_date > l.period_start && (!i || l.period_start === s.lines[i - 1].due_date)));
  }
});
test('month ends clamp', () => { assert.equal(addMonths('2026-01-31', 1), '2026-02-28'); assert.equal(addMonths('2028-01-31', 1), '2028-02-29'); assert.equal(addMonths('2026-11-30', 3), '2027-02-28'); });
test('fixed maturity date is used for the term', () => { const s = buildSchedule(365_000, t({ rate_bps: 1000, maturity_date: '2026-01-11', start_date: '2026-01-01' }), '2025-12-01'); assert.equal(s.total, 1000); assert.equal(s.start, '2026-01-01'); });
test('accrual is monotonic and ends exactly at the total', () => {
  const s = buildSchedule(777_777, t({ frequency: 'quarterly' }), '2026-01-31'); let prev = 0;
  for (let d = Date.parse('2026-01-31'); d <= Date.parse('2027-02-05'); d += 86400000) { const a = accruedTo(s.lines, new Date(d).toISOString().slice(0, 10)); assert.ok(a >= prev && a <= s.total); prev = a; }
  assert.equal(prev, s.total); assert.equal(accruedTo(s.lines, '2026-01-31'), 0);
});
