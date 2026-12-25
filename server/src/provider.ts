// Payment provider boundary. Only the sandbox exists; a live adapter must implement the same
// interface and report results through signed webhooks, never by touching the ledger.
import { one, pool, tx, type Tx } from './db.ts';
import { AppError, bad } from './errors.ts';
import { sign, verifySignature, refCode } from './crypto.ts';
import { ACC, post, walletCode, balanceOf } from './ledger.ts';
import { notify } from './notify.ts';
import { audit, SYSTEM } from './audit.ts';
import { fmt } from './money.ts';
/** What is really connected. Set one to true only in the change that adds its adapter: test mode cannot be turned off before. */
export const LIVE: { payments: boolean; identity: boolean } = { payments: false, identity: false };
export interface PaymentProvider {
  name: string;
  lookup(method: 'momo' | 'bank', account: string, institution: string): Promise<{ name: string }>;
  /** Outcome the provider will report for an outgoing payment. */
  outcome(tx: any): 'success' | 'failed';
}
export const INSTITUTIONS = {
  momo: ['Sandbox Mobile Money', 'Sandbox Cash Wallet'],
  bank: ['Sandbox National Bank', 'Sandbox Community Bank', 'Sandbox Trust Bank'],
};
export const sandbox: PaymentProvider = {
  name: 'sandbox',
  async lookup(method, account, institution) {
    if (!INSTITUTIONS[method].includes(institution)) throw bad('Choose a provider from the list.');
    if (method === 'momo' ? !/^\+?\d{9,15}$/.test(account) : !/^\d{8,17}$/.test(account)) throw bad(method === 'momo' ? 'Enter a valid mobile money number.' : 'Enter a valid account number (8 to 17 digits).');
    if (account.endsWith('9999')) throw new AppError(404, 'no_recipient', 'No account was found for those details.');
    return { name: `Sandbox recipient ${account.slice(-4)}` };
  },
  outcome: t => String(t.metadata?.account ?? '').endsWith('0000') ? 'failed' : 'success',
};
/** Handles a signed provider callback. Safe to receive any number of times. */
export async function handleWebhook(raw: string, ts: string, sig: string) {
  if (!verifySignature(raw, ts, sig)) throw new AppError(401, 'bad_signature', 'Invalid signature.');
  const e = JSON.parse(raw) as { id: string; providerRef: string; status: 'success' | 'failed'; amount: number; reason?: string };
  return tx(async c => {
    const fresh = await c.query('INSERT INTO payment_events(id,provider,payload) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [e.id, 'sandbox', raw]);
    if (!fresh.rowCount) return { duplicate: true };
    const t = await one(c, 'SELECT * FROM transactions WHERE provider_ref=$1 FOR UPDATE', [e.providerRef]);
    if (!t) throw new AppError(404, 'not_found', 'Unknown payment.');
    if (t.status !== 'pending') return { duplicate: true };
    if (t.amount !== e.amount) throw new AppError(409, 'amount_mismatch', 'Amount does not match.');
    await settle(c, t, e.status, e.reason);
    return { ok: true };
  });
}
async function settle(c: Tx, t: any, status: 'success' | 'failed', reason = 'Declined by provider') {
  const w = walletCode(t.user_id), incoming = t.type === 'deposit', total = t.amount + t.fee, ok = status === 'success';
  if (incoming && ok) await post(c, t.id, 'Deposit settled', [[ACC.cash, 'D', t.amount], [w, 'C', t.amount - t.fee], [ACC.fees, 'C', t.fee]]);
  if (!incoming && ok) await post(c, t.id, 'External payment settled', [[ACC.clearing, 'D', total], [ACC.cash, 'C', t.amount], [ACC.fees, 'C', t.fee]]);
  if (!incoming && !ok) await post(c, t.id, 'External payment failed, refunded', [[ACC.clearing, 'D', total], [w, 'C', total]]);
  await c.query('UPDATE transactions SET status=$2, failure_reason=$3, completed_at=now() WHERE id=$1', [t.id, ok ? 'completed' : 'failed', ok ? null : reason]);
  const vars = { balance: fmt(await balanceOf(c, w)), amount: fmt(t.amount), ref: t.reference, to: t.metadata.accountName ?? 'your account' };
  await notify(c, t.user_id, incoming ? (ok ? 'deposit' : 'deposit_failed') : !ok ? 'transfer_failed' : t.type === 'withdrawal' ? 'withdrawal' : 'transfer_sent', vars, '/activity/' + t.id);
  await audit(c, SYSTEM, `payment.${ok ? 'settled' : 'failed'}`, ['transaction', t.id], { reference: t.reference, reason: ok ? undefined : reason });
}
/** The sandbox signs and delivers its own callback through the same door a real provider would use. */
export async function sandboxCallback(t: any, status: 'success' | 'failed', reason?: string) {
  const raw = JSON.stringify({ id: 'evt_' + refCode(16), providerRef: t.provider_ref, status, amount: t.amount, reason });
  const ts = String(Math.floor(Date.now() / 1000));
  return handleWebhook(raw, ts, sign(raw, ts));
}
export async function settlePending(minAgeSeconds = 3) {
  const { rows } = await pool.query(`SELECT * FROM transactions WHERE status='pending' AND provider='sandbox' AND type<>'deposit' AND created_at < now()-make_interval(secs=>$1) LIMIT 100`, [minAgeSeconds]);
  for (const t of rows) await sandboxCallback(t, sandbox.outcome(t), 'Recipient account rejected the payment (sandbox)').catch(e => console.error('settle', t.reference, e));
}
