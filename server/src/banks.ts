// Finding a US bank by routing number or name, and when a bank transfer should arrive.
import { BANKS, NATIONAL } from './bankdata.ts';
import { AppError, bad } from './errors.ts';
import { getSetting } from './settings.ts';
type Bank = { name: string; key: string; numbers: string[]; national: boolean };
let all: Bank[] | undefined, byNumber: Map<string, Bank>;
const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
function load() {
  if (!all) {
    all = BANKS.split('\n').map((l, i) => { const [name, n] = l.split('|') as [string, string]; return { name, key: key(name), numbers: n.split(','), national: i < NATIONAL }; });
    byNumber = new Map(all.flatMap(b => b.numbers.map(n => [n, b] as const)));
  }
  return all;
}
/** The check digit catches a mistyped routing number. */
export const validRouting = (r: string) => /^\d{9}$/.test(r) && r !== '000000000' && [...r].reduce((s, c, i) => s + Number(c) * [3, 7, 1][i % 3]!, 0) % 10 === 0;
export const bankOf = (routing: string) => { load(); return byNumber.get(routing)?.name ?? null; };
const custom = async () => (await getSetting('institutions')).bank;
/** `askRouting`: several different banks share this name, so only the number says which one it is. */
export async function findBanks(q: string) {
  const k = key(q); if (k.length < 2) return [];
  const rank = (b: Bank) => b.key.startsWith(k) ? 0 : b.key.includes(' ' + k) ? 1 : 2;
  const own = (await custom()).filter(n => key(n).includes(k)).map(name => ({ name, routing: '', askRouting: false }));
  const found = load().filter(b => b.key.includes(k)).sort((a, b) => rank(a) - rank(b) || Number(b.national) - Number(a.national) || a.name.localeCompare(b.name));
  return [...own, ...found.filter(b => !own.some(o => key(o.name) === b.key)).map(b => ({ name: b.name, routing: b.numbers.length === 1 ? b.numbers[0]! : '', askRouting: b.numbers.length > 1 && !b.national }))].slice(0, 8);
}
const field = (f: string, m: string) => new AppError(400, 'validation', m, { fields: { [f]: m } });
/** Settles which bank is meant. A known routing number always wins over a typed name. */
export async function checkBank(d: { account: string; institution: string; routing: string }) {
  if (!/^\d{4,17}$/.test(d.account)) throw field('account', 'Enter the account number, 4 to 17 digits.');
  const typed = d.institution.trim();
  if (d.routing) {
    if (!validRouting(d.routing)) throw field('routing', 'That routing number is not right. Check the 9 digits.');
    const name = bankOf(d.routing) ?? typed; if (name.length < 2) throw field('institution', 'Type the name of the bank.');
    return { institution: name, routing: d.routing };
  }
  if (typed.length < 2) throw bad('Enter a routing number or choose a bank.');
  const own = (await custom()).find(n => key(n) === key(typed)); if (own) return { institution: own, routing: '' };
  const b = load().find(x => x.key === key(typed));
  if (!b) throw field('routing', 'We do not know that bank. Add its routing number.');
  if (b.numbers.length > 1 && !b.national) throw field('routing', 'More than one bank has this name. Add the routing number.');
  return { institution: b.name, routing: b.numbers.length === 1 ? b.numbers[0]! : '' };
}
export const BANK_DAYS = 7;
const iso = (d: Date) => d.toISOString().slice(0, 10), utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d));
/** Days the Federal Reserve is closed. One that falls on a Sunday moves to Monday; a Saturday one does not move. */
function closed(d: Date) {
  const y = d.getUTCFullYear(), nth = (m: number, wd: number, n: number) => { const f = utc(y, m, 1); return iso(utc(y, m, 1 + (wd - f.getUTCDay() + 7) % 7 + (n - 1) * 7)); }, lastMay = utc(y, 5, 0);
  const fixed = [[0, 1], [5, 19], [6, 4], [10, 11], [11, 25]].map(([m, x]) => { const h = utc(y, m!, x!); return iso(h.getUTCDay() === 0 ? utc(y, m!, x! + 1) : h); });
  return [0, 6].includes(d.getUTCDay()) || [...fixed, nth(0, 1, 3), nth(1, 1, 3), iso(utc(y, 4, 31 - (lastMay.getUTCDay() + 6) % 7)), nth(8, 1, 1), nth(9, 1, 2), nth(10, 4, 4)].includes(iso(d));
}
export function businessDaysAfter(from: Date, n: number) { const d = utc(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()); while (n > 0) { d.setUTCDate(d.getUTCDate() + 1); if (!closed(d)) n--; } return iso(d); }
