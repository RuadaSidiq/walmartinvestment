// The switches administrators turn on and off in Settings. Each one takes effect straight away and none waits for another.
import { getSetting, type SettingsMap } from './settings.ts';
import { pool, type Db } from './db.ts';
import { AppError, conflict } from './errors.ts';
import { codeHash } from './crypto.ts';
type Access = SettingsMap['access'];
export const SWITCHES = ['demo', 'invite', 'bank', 'momo', 'phone', 'address', 'dateOfBirth', 'ssn', 'idDocument'] as const satisfies readonly (keyof Access)[];
/** What customers can be asked for. The `everything` switch sets them all at once. */
export const ASKED = ['phone', 'address', 'dateOfBirth', 'ssn', 'idDocument'] as const satisfies readonly (typeof SWITCHES[number])[];
/** Money made by hand and a business date moved by hand belong to demo mode. */
export async function requireDemo(c: Db = pool) { if (!(await getSetting('access', c)).demo) throw conflict('Turn demo mode on in Settings to do this.', 'demo_off'); }
export async function checkInvite(given: unknown) {
  const a = await getSetting('access'); if (!a.invite) return;
  if (!a.code || codeHash(String(given ?? '').trim().toUpperCase()) !== codeHash(a.code)) throw new AppError(400, 'invite_code', 'Enter the invite code you were given.', { fields: { inviteCode: 'That code is not right. Ask the person who invited you.' } });
}
/** Nothing goes to or comes from outside until its connection is switched on. */
export async function requireConnected(method: 'bank' | 'momo') {
  if (!(await getSetting('access'))[method]) throw conflict(method === 'bank' ? 'No bank is connected yet.' : 'Mobile money is not connected yet.', 'not_connected');
}
export const asks = async () => { const { phone, address, dateOfBirth, ssn, idDocument } = await getSetting('access'); return { phone, address, dateOfBirth, ssn, idDocument }; };
