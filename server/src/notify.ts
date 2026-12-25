import { many, one, type Db } from './db.ts';
import { BRAND } from './brand.ts';
import { notice } from './mode.ts';
import { deliverable } from './email.ts';
type T = [title: string, body: string, email: boolean, sms: boolean];
export const templateDefaults: Record<string, T> = {
  welcome: ['Welcome, {name}', 'Your account is open with a balance of zero. Finish your profile when you are ready to send money.', true, false],
  kyc_approved: ['Your account is ready', 'You can now add, send, withdraw and invest money.', true, true],
  kyc_rejected: ['Your profile needs a change', 'Reason: {reason}. Update your profile and send it again.', true, true],
  deposit: ['Deposit completed', '{amount} was added to your wallet. Ref {ref}.', true, false],
  deposit_failed: ['Deposit failed', 'Your deposit of {amount} did not go through. Ref {ref}.', true, false],
  withdrawal: ['Withdrawal completed', '{amount} was sent to {to}. Ref {ref}.', true, true],
  transfer_sent: ['You sent {amount}', '{amount} was sent to {to}. Your balance is now {balance}. Ref {ref}.', true, false],
  transfer_received: ['{from} sent you {amount}', '{amount} from {from} is in your wallet. Your balance is now {balance}. Ref {ref}.', true, true],
  transfer_failed: ['Payment failed and refunded', '{amount} to {to} failed. The amount and fee are back in your wallet. Ref {ref}.', true, true],
  funds_received: ['Funds received', '{amount} was added to your wallet by our team. Ref {ref}.', true, true],
  funds_removed: ['Wallet adjusted', '{amount} was taken from your wallet by our team. Reason: {reason}. Ref {ref}.', true, true],
  opportunity: ['New opportunity: {product}', 'A new product is open in the marketplace. Read its terms and risks before investing.', true, false],
  investment_confirmed: ['Investment confirmed', '{amount} is now invested in {product}. Matures {date}.', true, false],
  investment_pending: ['Investment under review', 'Your {amount} application for {product} is awaiting approval. The money is on hold.', true, false],
  investment_rejected: ['Investment not approved', 'Your {amount} for {product} is back in your wallet. Reason: {reason}.', true, true],
  investment_exit: ['Early withdrawal completed', '{amount} from {product} is back in your wallet.', true, false],
  maturity_soon: ['Maturity coming up', '{product} matures on {date}.', true, false],
  payout: ['Payout credited', '{amount} from {product} is in your wallet. Ref {ref}.', true, true],
  payout_failed: ['Payout delayed', 'A payout from {product} could not be completed yet. Our team is reviewing it.', true, false],
  account_changed: ['Your account was updated', '{event}', true, false],
  admin_message: ['{title}', '{message}', true, false],
  security: ['Security alert', '{event}. If this was not you, contact support.', true, true],
};
// Really emailed when a provider is set. Every other kind stays in the outbox.
const LIVE = new Set(['welcome', 'transfer_sent', 'transfer_received', 'transfer_failed', 'funds_received', 'admin_message', 'kyc_approved', 'kyc_rejected']);
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '').replace(/\.\.(?=\s|$)/g, '.'); // "Ama M." at the end of a sentence
export async function notify(c: Db, userId: string, kind: keyof typeof templateDefaults | string, vars: Record<string, string> = {}, link?: string) {
  const t = await one(c, 'SELECT * FROM notification_templates WHERE kind=$1', [kind]);
  const d = templateDefaults[kind];
  const title = fill(t?.title ?? d[0], vars), body = fill(t?.body ?? d[1], vars);
  await c.query('INSERT INTO notifications(user_id,kind,title,body,link,push_pending) SELECT $1,$2,$3,$4,$5, EXISTS (SELECT 1 FROM push_subscriptions WHERE user_id=$1)', [userId, kind, title, body, link ?? null]);
  const u = await one(c, 'SELECT email, phone, email_verified_at FROM users WHERE id=$1', [userId]);
  if (t?.email ?? d[2]) await outbox(c, 'email', u.email, title, body, { live: LIVE.has(kind) && (kind === 'welcome' || !!u.email_verified_at) });
  if (u.phone && (t?.sms ?? d[3])) await outbox(c, 'sms', u.phone, null, `${title}: ${body}`);
}
export const outbox = async (c: Db, channel: 'email' | 'sms', to: string, subject: string | null, body: string, o: { live?: boolean; secret?: boolean } = {}) => {
  const line = await notice(c);
  return c.query('INSERT INTO message_outbox(channel,recipient,subject,body,status,secret) VALUES ($1,$2,$3,$4,$5,$6)', [channel, to, subject && `[${BRAND}] ${subject}`, line ? `${body}\n\n${line}.` : body, channel === 'email' && o.live && deliverable(to) ? 'queued' : 'held_demo', !!o.secret]);
};
export async function templates(c: Db) {
  const saved = Object.fromEntries((await many(c, 'SELECT * FROM notification_templates')).map(t => [t.kind, t]));
  return Object.entries(templateDefaults).map(([kind, d]) => saved[kind] ?? { kind, title: d[0], body: d[1], email: d[2], sms: d[3] });
}
