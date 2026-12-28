// Payment provider boundary. No provider is connected. An adapter sends outgoing payments and reports every
// result to /api/webhooks/payments, signed. Until a report arrives a payment stays pending: nothing here settles one by itself.
import { one, pool, tx, type Tx } from './db.ts';
import { AppError, bad } from './errors.ts';
import { sign, verifySignature, refCode } from './crypto.ts';
import { ACC, post, walletCode, balanceOf } from './ledger.ts';
import { notify } from './notify.ts';
import { getSetting } from './settings.ts';
import { audit, SYSTEM } from './audit.ts';
import { checkBank } from './banks.ts';
import { fmt } from './money.ts';
export interface PaymentProvider {
  name: string;
  lookup(method: 'momo' | 'bank', d: { account: string; institution: string; routing: string }): Promise<{ name: string; institution: string; routing: string }>;
}
export const sandbox: PaymentProvider = {
  name: 'sandbox',
  async lookup(method, { account, institution, routing }) {
    const at = method === 'bank' ? await checkBank({ account, institution, routing }) : { institution, routing: '' };
    if (method === 'momo') {
      if (!(await getSetting('institutions')).momo.includes(institution)) throw bad('Choose a provider from the list.');
      if (!/^\+?\d{9,15}$/.test(account)) throw bad('Enter a valid mobile money number.');
    }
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
/** With no provider connected nobody can confirm a bank payment, so when its last day has passed the money goes back to the wallet.
 *  A connected provider has its own name here and reports its own failures, so a payment it is still sending is never returned twice. */
export async function returnUnconfirmed(today = new Date().toISOString().slice(0, 10)) {
  const { rows } = await pool.query(`SELECT id FROM transactions WHERE status='pending' AND provider='sandbox' AND metadata ? 'expectedBy' AND metadata->>'expectedBy'<$1 LIMIT 200`, [today]);
  for (const { id } of rows) await tx(async c => { const t = await one(c, `SELECT * FROM transactions WHERE id=$1 AND status='pending' FOR UPDATE`, [id]); if (t) await settle(c, t, 'failed', 'The bank did not confirm this payment in time'); });
}
/** Goes through the same signed door a provider uses. The app itself only ever reports a cancellation: success has to come from the provider. */
export async function report(t: any, status: 'success' | 'failed', reason?: string) {
  const raw = JSON.stringify({ id: 'evt_' + refCode(16), providerRef: t.provider_ref, status, amount: t.amount, reason });
  const ts = String(Math.floor(Date.now() / 1000));
  return handleWebhook(raw, ts, sign(raw, ts));
}
