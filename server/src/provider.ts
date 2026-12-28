// Payment provider boundary. No provider is connected. An adapter sends outgoing payments and reports every
// result to /api/webhooks/payments, signed. Until a report arrives, or a person pays it by hand, a payment stays pending: nothing here settles one by itself.
import { one, pool, tx, type Tx } from './db.ts';
import { AppError, conflict, missing } from './errors.ts';
import { sign, verifySignature, refCode } from './crypto.ts';
import { ACC, post, walletCode, balanceOf } from './ledger.ts';
import { notify } from './notify.ts';
import { audit, SYSTEM, type Actor } from './audit.ts';
import { checkBank } from './banks.ts';
import { fmt } from './money.ts';
export interface PaymentProvider {
  name: string;
  lookup(d: { account: string; institution: string; routing: string }): Promise<{ name: string; institution: string; routing: string }>;
}
export const sandbox: PaymentProvider = {
  name: 'sandbox',
  async lookup({ account, institution, routing }) {
    const at = await checkBank({ account, institution, routing });
    if (account.endsWith('9999')) throw new AppError(404, 'no_recipient', 'No account was found for those details.');
    return { name: `Account ending ${account.slice(-4)}`, ...at };
  },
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
async function settle(c: Tx, t: any, status: 'success' | 'failed', reason = 'Declined by provider', by: Actor = SYSTEM) {
  const w = walletCode(t.user_id), incoming = t.type === 'deposit', total = t.amount + t.fee, ok = status === 'success';
  if (incoming && ok) await post(c, t.id, 'Deposit settled', [[ACC.cash, 'D', t.amount], [w, 'C', t.amount - t.fee], [ACC.fees, 'C', t.fee]]);
  if (!incoming && ok) await post(c, t.id, 'External payment settled', [[ACC.clearing, 'D', total], [ACC.cash, 'C', t.amount], [ACC.fees, 'C', t.fee]]);
  if (!incoming && !ok) await post(c, t.id, 'External payment failed, refunded', [[ACC.clearing, 'D', total], [w, 'C', total]]);
  await c.query('UPDATE transactions SET status=$2, failure_reason=$3, completed_at=now() WHERE id=$1', [t.id, ok ? 'completed' : 'failed', ok ? null : reason]);
  const vars = { balance: fmt(await balanceOf(c, w)), amount: fmt(t.amount), ref: t.reference, to: t.metadata.accountName ?? 'your account', confirmation: t.metadata.confirmation ?? '' };
  await notify(c, t.user_id, incoming ? (ok ? 'deposit' : 'deposit_failed') : !ok ? 'transfer_failed' : t.metadata.confirmation ? 'transfer_paid' : t.type === 'withdrawal' ? 'withdrawal' : 'transfer_sent', vars, '/activity/' + t.id);
  await audit(c, by, `payment.${ok ? 'settled' : 'failed'}`, ['transaction', t.id], { reference: t.reference, reason: ok ? undefined : reason, confirmation: t.metadata.confirmation });
}
/** Bank transfers a person pays from the company's own bank account. Starting one keeps it from going back by itself or being paid twice. */
export async function byHand(id: string, by: Actor, who: string, step: { start: true } | { confirmation: string } | { returned: string }) {
  return tx(async c => {
    const t = await one(c, `SELECT * FROM transactions WHERE id=$1 AND provider='sandbox' AND metadata ? 'expectedBy' FOR UPDATE`, [id]);
    if (!t) throw missing('Transfer not found.'); if (t.status !== 'pending') throw conflict(t.status === 'completed' ? 'This was already paid.' : 'This was already sent back.');
    if ('confirmation' in step && !t.metadata.payingBy) throw conflict('Press Pay this first.');
    // One person at a time, so it is never paid twice, or paid and sent back. Someone whose account was closed no longer holds it.
    if (t.metadata.payingBy && t.metadata.payingBy !== by.id && await one(c, `SELECT 1 FROM admin_users WHERE id=$1 AND status='active'`, [t.metadata.payingBy])) throw conflict(`${t.metadata.payingName} is already paying this one.`);
    if ('returned' in step) return settle(c, t, 'failed', step.returned, by);
    t.metadata = { ...t.metadata, payingBy: by.id, payingName: who, ...('confirmation' in step ? { confirmation: step.confirmation } : {}) };
    await c.query('UPDATE transactions SET metadata=$2 WHERE id=$1', [id, t.metadata]);
    if ('confirmation' in step) await settle(c, t, 'success', undefined, by); else await audit(c, by, 'payment.started', ['transaction', id], { reference: t.reference });
  });
}
/** A bank transfer nobody started by its last day goes back to the wallet.
 *  A connected provider has its own name here and reports its own failures, so a payment it is still sending is never returned twice. */
export async function returnUnconfirmed(today = new Date().toISOString().slice(0, 10)) {
  const { rows } = await pool.query(`SELECT id FROM transactions WHERE status='pending' AND provider='sandbox' AND metadata ? 'expectedBy' AND NOT metadata ? 'payingBy' AND metadata->>'expectedBy'<$1 LIMIT 200`, [today]);
  for (const { id } of rows) await tx(async c => { const t = await one(c, `SELECT * FROM transactions WHERE id=$1 AND status='pending' AND NOT metadata ? 'payingBy' FOR UPDATE`, [id]); if (t) await settle(c, t, 'failed', 'This transfer could not be sent in time'); });
}
/** Goes through the same signed door a provider uses. The app itself only ever reports a cancellation: success has to come from the provider. */
export async function report(t: any, status: 'success' | 'failed', reason?: string) {
  const raw = JSON.stringify({ id: 'evt_' + refCode(16), providerRef: t.provider_ref, status, amount: t.amount, reason });
  const ts = String(Math.floor(Date.now() / 1000));
  return handleWebhook(raw, ts, sign(raw, ts));
}
