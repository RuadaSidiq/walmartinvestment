// Test mode: the one switch behind every "no real money" line. A Super Administrator turns it off in Settings, once what it says would be true.
import { z } from 'zod';
import { one, pool, type Db } from './db.ts';
import { NOTICE } from './brand.ts';
import { conflict } from './errors.ts';
import { LIVE } from './provider.ts';
import { getSetting } from './settings.ts';
export const testMode = async (c: Db = pool) => (await getSetting('mode', c)).test;
/** The line to show, or nothing once the platform is live. */
export const notice = async (c: Db = pool) => await testMode(c) ? NOTICE : '';
export async function requireTest(c: Db = pool) { if (!await testMode(c)) throw conflict('This only works in test mode.', 'live_mode'); }
export async function readiness(c: Db = pool) {
  const pretend = !!await one(c, `SELECT 1 FROM transactions WHERE type IN ('opening','treasury_topup') OR provider='sandbox' LIMIT 1`), s = await getSetting('support', c);
  return [
    { id: 'payments', label: 'A real payment provider is connected', ok: LIVE.payments, how: 'Deposits, withdrawals and outside transfers are pretend until a licensed provider is connected.' },
    { id: 'identity', label: 'A real identity check is connected', ok: LIVE.identity, how: 'A verification service has to collect and hold customers’ ID. This app does not.' },
    { id: 'money', label: 'Pretend money is cleared', ok: !pretend, how: 'The $50 billion treasury and every balance today are pretend. Start live on an empty database.' },
    { id: 'support', label: 'Your real support email is set', ok: !/\.(example|test|invalid)$/i.test(s.email), how: 'Change it in Settings, Brand and contact.' },
  ];
}
export const modeChange = z.discriminatedUnion('test', [z.object({ test: z.literal(true) }),
  z.object({ test: z.literal(false), regulator: z.string().trim().min(2, 'Enter the regulator').max(120), licence: z.string().trim().min(3, 'Enter the licence or registration number').max(80) })]);
