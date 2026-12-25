import { CURRENCY } from './brand.ts';
export function fmt(n: number) {
  const s = Math.abs(n), whole = Math.floor(s / 100).toString().replace(/\B(?=(\d{3})+$)/g, ',');
  return `${n < 0 ? '-' : ''}${CURRENCY.symbol}${whole}.${String(s % 100).padStart(2, '0')}`;
}
