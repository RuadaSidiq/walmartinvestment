// What every install needs before anyone signs in: roles, chart of accounts and the treasury.
import { one, tx, lock } from './db.ts';
import { ACC, CHART, insertTx, post } from './ledger.ts';
import { PERMISSIONS, ROLES } from './roles.ts';
import { defaults, putSetting } from './settings.ts';
import { refCode } from './crypto.ts';
export const TREASURY = 5_000_000_000_000; // $50 billion in cents
export async function baseline() {
  await tx(async c => {
    await lock(c, 'baseline', 'all');
    for (const [id, d] of Object.entries(PERMISSIONS)) await c.query('INSERT INTO permissions VALUES ($1,$2) ON CONFLICT (id) DO UPDATE SET description=$2', [id, d]);
    await c.query('DELETE FROM role_permissions');
    for (const [id, [name, desc, perms]] of Object.entries(ROLES)) {
      await c.query('INSERT INTO roles VALUES ($1,$2,$3) ON CONFLICT (id) DO UPDATE SET name=$2, description=$3', [id, name, desc]);
      for (const p of perms) await c.query('INSERT INTO role_permissions VALUES ($1,$2)', [id, p]);
    }
    for (const a of CHART) await c.query('INSERT INTO ledger_accounts(code,name,type,normal_side) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', a);
    if (!await one(c, `SELECT 1 FROM settings WHERE key='access'`)) await putSetting(c, 'access', { ...defaults.access, code: refCode(8) }, null);
    if (!await one(c, `SELECT 1 FROM transactions WHERE type='opening'`)) {
      const t = await insertTx(c, { type: 'opening', kind: 'OPN', status: 'completed', amount: TREASURY, description: 'Opening treasury' });
      await post(c, t.id, 'Opening treasury', [[ACC.cash, 'D', TREASURY], [ACC.treasury, 'C', TREASURY]]);
    }
  });
}
