import { one, type Db, type Tx } from './db.ts';
import { AppError } from './errors.ts';
import { refCode } from './crypto.ts';
import { REF_PREFIX } from './brand.ts';
// Chart of accounts. Balances are held on their normal side and the database refuses to let any go negative.
export const ACC = {
  cash: '1000', clearing: '2300', principal: '2100', held: '2150', accrued: '2200',
  treasury: '3000', realised: '3200', fees: '4000', exitFees: '4100', returnsExpense: '5000',
} as const;
export const CHART: [string, string, string, 'D' | 'C'][] = [
  ['1000', 'Demo cash and settlement', 'asset', 'D'],
  ['2100', 'Investment principal held', 'liability', 'C'],
  ['2150', 'Investment applications on hold', 'liability', 'C'],
  ['2200', 'Accrued returns payable', 'liability', 'C'],
  ['2300', 'External payments clearing', 'liability', 'C'],
  ['3000', 'Demo treasury', 'equity', 'C'],
  ['3200', 'Returns funding used', 'equity', 'C'],
  ['4000', 'Fee revenue', 'revenue', 'C'],
  ['4100', 'Early withdrawal fee revenue', 'revenue', 'C'],
  ['5000', 'Investment returns expense', 'expense', 'D'],
];
export const walletCode = (userId: string) => 'wallet:' + userId;
export const poolCode = (productId: string) => 'pool:' + productId;
export type Leg = [code: string, side: 'D' | 'C', amount: number];

export async function post(c: Tx, transactionId: string | null, description: string, legs: Leg[]) {
  legs = legs.filter(l => l[2] !== 0);
  const codes = [...new Set(legs.map(l => l[0]))];
  // Lock in a stable order so two transfers crossing each other cannot deadlock.
  const { rows } = await c.query('SELECT id, code FROM ledger_accounts WHERE code = ANY($1) ORDER BY id FOR UPDATE', [codes]);
  const id = Object.fromEntries(rows.map(r => [r.code, r.id]));
  for (const code of codes) if (!id[code]) throw new Error('unknown ledger account ' + code);
  const j = await one(c, 'INSERT INTO ledger_journals(transaction_id,description) VALUES ($1,$2) RETURNING id', [transactionId, description]);
  for (const [code, side, amount] of legs) {
    if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('bad ledger amount');
    try {
      await c.query('INSERT INTO ledger_entries(journal_id,account_id,side,amount,balance_after) VALUES ($1,$2,$3,$4,0)', [j.id, id[code], side, amount]);
    } catch (e: any) {
      if (e.constraint === 'ledger_accounts_balance_check')
        throw new AppError(422, 'insufficient_funds', code.startsWith('wallet:') ? 'There is not enough money in the wallet for this.' : code === ACC.treasury ? 'The demo treasury does not have enough funds.' : code.startsWith('pool:') ? 'The product does not have enough funded returns for this payout.' : 'Insufficient funds in ledger account ' + code);
      throw e;
    }
  }
  return j.id as number;
}
export const balanceOf = async (c: Db, code: string): Promise<number> => (await one(c, 'SELECT balance FROM ledger_accounts WHERE code=$1', [code]))?.balance ?? 0;
export const newRef = (kind: string) => `${REF_PREFIX}-${kind}-${refCode()}`;

export type NewTx = {
  type: string; kind: string; status: 'pending' | 'completed'; userId?: string | null; counterparty?: string | null; amount: number; fee?: number;
  description?: string; metadata?: object; provider?: string; idem?: string; hash?: string; admin?: string | null; reference?: string;
};
export const insertTx = (c: Tx, t: NewTx) => one(c, `INSERT INTO transactions
  (reference,type,status,user_id,counterparty_user_id,amount,fee,description,metadata,provider,provider_ref,idempotency_key,request_hash,created_by_admin,completed_at)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, CASE WHEN $3='completed' THEN now() END) RETURNING *`,
  [t.reference ?? newRef(t.kind), t.type, t.status, t.userId ?? null, t.counterparty ?? null, t.amount, t.fee ?? 0, t.description ?? '',
    JSON.stringify(t.metadata ?? {}), t.provider ?? null, t.provider ? 'SBX-' + refCode(14) : null, t.idem ?? null, t.hash ?? null, t.admin ?? null]);
