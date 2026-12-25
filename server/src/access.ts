// Who may open an account. While payments are not connected, sign-up is for the team only and needs its code.
import { z } from 'zod';
import { one, pool, type Db } from './db.ts';
import { AppError, conflict } from './errors.ts';
import { codeHash } from './crypto.ts';
import { LIVE } from './provider.ts';
import { getSetting } from './settings.ts';
export const teamOnly = async (c: Db = pool) => (await getSetting('access', c)).teamOnly;
/** Money made without a payment provider stops the moment the public can join. */
export async function requireTeamOnly(c: Db = pool) { if (!await teamOnly(c)) throw conflict('This is closed once sign-up is open to the public.', 'public'); }
export async function checkTeamCode(given: unknown) {
  const a = await getSetting('access'); if (!a.teamOnly) return;
  if (!a.code || codeHash(String(given ?? '').trim().toUpperCase()) !== codeHash(a.code)) throw new AppError(400, 'team_code', 'Enter the team code you were given.', { fields: { teamCode: 'That code is not right. Ask the person who invited you.' } });
}
export async function readiness(c: Db = pool) {
  const opening = !!await one(c, `SELECT 1 FROM transactions WHERE type IN ('opening','treasury_topup') OR provider='sandbox' LIMIT 1`), s = await getSetting('support', c);
  return [
    { id: 'payments', label: 'Connect a payment provider', ok: LIVE.payments, how: 'Until then, money added here or sent to a bank or mobile money does not leave or reach a real account.' },
    { id: 'identity', label: 'Connect an identity check', ok: LIVE.identity, how: 'The verification company collects and holds customers’ ID.' },
    { id: 'money', label: 'Start with real balances', ok: !opening, how: 'The $50 billion treasury and the balances sent from it are not backed by money in a bank. Open on an empty database.' },
    { id: 'support', label: 'Set your support email', ok: !!s.email && !/\.(example|test|invalid)$/i.test(s.email), how: 'Settings, Brand and support.' },
  ];
}
export const accessChange = z.discriminatedUnion('teamOnly', [z.object({ teamOnly: z.literal(true) }),
  z.object({ teamOnly: z.literal(false), regulator: z.string().trim().min(2, 'Enter the regulator').max(120), licence: z.string().trim().min(3, 'Enter the licence or registration number').max(80) })]);
