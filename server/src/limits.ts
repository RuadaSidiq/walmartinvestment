// What one customer may do: the defaults for their level, then anything an administrator set on the account.
import { one, pool, type Db, type Tx } from './db.ts';
import { AppError, conflict } from './errors.ts';
import { balanceOf, walletCode } from './ledger.ts';
import { getSetting, type SettingsMap } from './settings.ts';
export type Limits = Omit<SettingsMap['levels'][number], 'name'>;
export const EXTRA_LIMITS = ['sendsPerDay', 'withdrawTx', 'withdrawDaily', 'maxBalance'] as const;
export const ABILITIES = { send: 'Sending money', receive: 'Receiving money', withdraw: 'Withdrawals', deposit: 'Adding money', invest: 'Investing' } as const;
export type Ability = keyof typeof ABILITIES;
export const levelOf = (u: any) => u.kyc_status === 'approved' ? 2 : u.email_verified_at ? 1 : 0;
export async function limitsFor(u: any, c: Db = pool): Promise<Limits> {
  const { name: _, ...lv } = (await getSetting('levels', c))[levelOf(u)];
  return { ...lv, ...u.limit_overrides, perTx: u.per_tx_limit_override ?? lv.perTx, daily: u.daily_limit_override ?? lv.daily };
}
export function requireAbility(u: any, a: Ability) {
  if (u.restrictions.includes(a)) throw new AppError(403, 'restricted', `${ABILITIES[a]} is turned off on your account. Contact support.`);
}
export const accountOf = (c: Db, id: string) => one(c, `SELECT u.id, u.email_verified_at, p.kyc_status, p.per_tx_limit_override, p.daily_limit_override, p.limit_overrides, p.restrictions FROM users u JOIN customer_profiles p ON p.user_id=u.id WHERE u.id=$1`, [id]);
/** Call after money was added in the same database transaction: the wallet row is locked, so the check cannot be raced. */
export async function requireRoom(c: Tx, userId: string, message: string, extra = 0) {
  const { maxBalance } = await limitsFor(await accountOf(c, userId), c);
  if (maxBalance && await balanceOf(c, walletCode(userId)) + extra > maxBalance) throw conflict(message, 'balance_limit');
}
