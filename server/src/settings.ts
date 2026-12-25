import { z } from 'zod';
import { many, one, pool, type Db } from './db.ts';
import { addDays, isoDay } from './calc.ts';
const cents = z.number().int().min(0).max(1e13);
const fee = z.object({ flat: cents, bps: z.number().int().min(0).max(10000), cap: cents });
const colour = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour such as #123B2A');
const level = z.object({ name: z.string().min(1).max(40), perTx: cents, daily: cents, sendsPerDay: z.number().int().min(0).max(10_000), withdrawTx: cents, withdrawDaily: cents, maxBalance: cents }); // maxBalance 0 means no maximum
export const settingsSchema = {
  branding: z.object({ primary: colour, accent: colour, logoId: z.string().uuid().nullable(), tagline: z.string().max(120) }),
  support: z.object({ email: z.string().email(), phone: z.string().max(40), address: z.string().max(200), hours: z.string().max(100) }),
  fees: z.object({ transfer_internal: fee, transfer_momo: fee, transfer_bank: fee, withdrawal: fee, deposit: fee }),
  levels: z.array(level).length(3),
  kyc: z.object({ requiredForInvesting: z.boolean(), requiredForWithdrawal: z.boolean(), documentTypes: z.array(z.string().min(2).max(60)).min(1).max(10) }),
  methods: z.object({ transfer_internal: z.boolean(), transfer_momo: z.boolean(), transfer_bank: z.boolean(), withdrawal: z.boolean(), deposit: z.boolean() }),
  approvals: z.object({ treasuryThreshold: cents, payoutThreshold: cents }),
  productDefaults: z.object({ minAmount: cents, maxAmount: cents, capacity: cents, rateBps: z.number().int().min(0).max(100000), durationMonths: z.number().int().min(1).max(600), terms: z.string().max(5000) }),
  maintenance: z.object({ enabled: z.boolean(), message: z.string().max(300) }),
  demoClock: z.object({ offsetDays: z.number().int().min(0).max(36500) }),
  mode: z.object({ test: z.boolean(), regulator: z.string().optional(), licence: z.string().optional() }), // changed only through /admin/mode
};
export type Key = keyof typeof settingsSchema;
export type SettingsMap = { [K in Key]: z.infer<(typeof settingsSchema)[K]> };
const f = (flat: number, bps: number, cap: number) => ({ flat, bps, cap });
export const defaults: SettingsMap = {
  branding: { primary: '#123B2A', accent: '#C8F169', logoId: null, tagline: 'Move money. Grow steadily.' },
  support: { email: 'support@crestfield.example', phone: '+000 000 0000', address: '', hours: 'Mon to Fri, 8am to 6pm' },
  fees: { transfer_internal: f(0, 0, 0), transfer_momo: f(50, 75, 2000), transfer_bank: f(200, 50, 5000), withdrawal: f(100, 50, 5000), deposit: f(0, 0, 0) },
  levels: [
    { name: 'Starter', perTx: 50_000, daily: 100_000, sendsPerDay: 20, withdrawTx: 50_000, withdrawDaily: 100_000, maxBalance: 0 },
    { name: 'Contact verified', perTx: 500_000, daily: 1_000_000, sendsPerDay: 50, withdrawTx: 500_000, withdrawDaily: 1_000_000, maxBalance: 0 },
    { name: 'Approved', perTx: 100_000_000, daily: 500_000_000, sendsPerDay: 100, withdrawTx: 100_000_000, withdrawDaily: 500_000_000, maxBalance: 0 },
  ],
  kyc: { requiredForInvesting: true, requiredForWithdrawal: true, documentTypes: ['National ID', 'Passport', 'Driver licence'] },
  methods: { transfer_internal: true, transfer_momo: true, transfer_bank: true, withdrawal: true, deposit: true },
  approvals: { treasuryThreshold: 100_000_000, payoutThreshold: 5_000_000 },
  productDefaults: { minAmount: 10_000, maxAmount: 10_000_000, capacity: 500_000_000, rateBps: 1000, durationMonths: 12, terms: 'Projected returns are illustrations and are not guaranteed. You could receive less than projected.' },
  maintenance: { enabled: false, message: 'We are doing some maintenance. Please check back shortly.' },
  demoClock: { offsetDays: 0 },
  mode: { test: true },
};
/** Levels saved before a limit existed take its default. */
const whole = (key: string, v: any) => key === 'levels' ? v.map((l: any, i: number) => ({ ...defaults.levels[i], ...l })) : v;
export async function getSetting<K extends Key>(key: K, c: Db = pool): Promise<SettingsMap[K]> {
  const r = await one(c, 'SELECT value FROM settings WHERE key=$1', [key]);
  return (r ? whole(key, r.value) : defaults[key]) as SettingsMap[K];
}
export async function allSettings(c: Db = pool): Promise<SettingsMap> {
  const out: any = structuredClone(defaults);
  for (const r of await many(c, 'SELECT key, value FROM settings')) if (r.key in out) out[r.key] = whole(r.key, r.value);
  return out;
}
export const putSetting = (c: Db, key: Key, value: unknown, by: string | null) =>
  c.query(`INSERT INTO settings(key,value,updated_by) VALUES ($1,$2,$3)
    ON CONFLICT (key) DO UPDATE SET value=$2, updated_by=$3, updated_at=now()`, [key, JSON.stringify(value), by]);
/** Business date used by schedules and accruals. The test clock can only move it forward. */
export async function businessDate(c: Db = pool) {
  return addDays(isoDay(Date.now()), (await getSetting('demoClock', c)).offsetDays);
}
