import { many, one, type Db } from './db.ts';
import { deliverable, type Meta } from './email.ts';
type T = [title: string, body: string, email: boolean, sms: boolean];
export const templateDefaults: Record<string, T> = {
  welcome: ['Welcome, {name}', 'Your account is open. Finish your profile when you are ready to send money.', true, false],
  kyc_approved: ['Your account is ready', 'You can now add, send, withdraw and invest money.', true, true],
  kyc_rejected: ['Your profile needs a change', 'Reason: {reason}. Update your profile and send it again.', true, true],
  deposit: ['You added {amount}', 'The money is in your wallet and ready to use.', true, false],
  deposit_failed: ['Your deposit did not go through', 'Nothing was added to your wallet. You can try again.', true, false],
  withdrawal: ['You withdrew {amount}', 'The money was paid to {to}.', true, true],
  transfer_sent: ['You sent {amount} to {to}', 'The money has arrived.', true, false],
  transfer_waiting: ['Transfer initiated: {amount} to {to}', 'Transfers outside our app, to other banks, can take up to 7 business days to arrive. If it cannot be sent, the money goes back to your wallet.', true, false],
  transfer_paid: ['{amount} to {to} was paid', 'Bank confirmation number: {confirmation}.', true, false],
  transfer_received: ['{from} sent you {amount}', 'The money is in your wallet and ready to use.', true, true],
  transfer_failed: ['Your payment to {to} did not go through', 'The amount and the fee are back in your wallet.', true, true],
  funds_received: ['You received {amount}', 'The money is in your wallet and ready to use.', true, true],
  funds_removed: ['{amount} was taken from your wallet', 'Our team made this change. Contact support if you have a question.', true, true],
  opportunity: ['New opportunity: {product}', 'A new product is open in the marketplace. Read its terms and risks before investing.', false, false],
  investment_confirmed: ['You invested {amount}', 'Your money is now in {product}. It matures on {date}.', true, false],
  investment_pending: ['Your investment is being reviewed', 'We have set the money aside while we review your application for {product}.', true, false],
  investment_rejected: ['Your investment was not approved', 'The money is back in your wallet.', true, true],
  investment_exit: ['Your early withdrawal is complete', 'The money from {product} is back in your wallet.', true, false],
  maturity_soon: ['{product} matures soon', 'It matures on {date}.', true, false],
  payout: ['{product} paid you {amount}', 'The money is in your wallet and ready to use.', true, true],
  payout_failed: ['Your payout is delayed', 'A payout from {product} could not be completed yet. Our team is working on it.', true, false],
  account_changed: ['Your account was updated', '{event}', true, false],
  admin_message: ['{title}', '{message}', true, false],
  support_reply: ['Support replied to you', '{message}', true, false],
  security: ['Security alert', '{event}. If this was not you, contact support.', true, true],
};
/** Notices about money show the amount large, with who it came from or went to. */
const MONEY: Record<string, [NonNullable<Meta['dir']>, string]> = {
  deposit: ['in', 'Added to your wallet'], deposit_failed: ['fail', 'Deposit not completed'], withdrawal: ['out', 'Withdrawn'], transfer_sent: ['out', 'Sent to {to}'], transfer_waiting: ['out', 'Processing, to {to}'], transfer_paid: ['out', 'Paid to {to}'], transfer_received: ['in', '{from} sent you'],
  transfer_failed: ['fail', 'Payment to {to} not completed'], funds_received: ['in', 'You received'], funds_removed: ['out', 'Taken from your wallet'], investment_confirmed: ['out', 'Invested in {product}'],
  investment_pending: ['out', 'Set aside for {product}'], investment_rejected: ['in', 'Back in your wallet'], investment_exit: ['in', 'Back from {product}'], payout: ['in', '{product} paid you'],
};
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '').replace(/\.\.(?=\s|$)/g, '.'); // "Ama M." at the end of a sentence
/** Tells a customer in the app, on their phone, and by email once they have confirmed the address. `personId` puts a face on it. */
export async function notify(c: Db, userId: string, kind: keyof typeof templateDefaults | string, given: Record<string, string> = {}, link?: string, personId?: string) {
  const vars = /^\d{4}-\d\d-\d\d$/.test(given.date ?? '') ? { ...given, date: new Date(given.date).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' }) } : given;
  const t = await one(c, 'SELECT * FROM notification_templates WHERE kind=$1', [kind]), d = templateDefaults[kind], m = MONEY[kind];
  const title = fill(t?.title ?? d[0], vars), body = fill(t?.body ?? d[1], vars), who = personId && await one(c, `SELECT first_name||' '||last_name AS name, photo FROM customer_profiles WHERE user_id=$1`, [personId]);
  const meta: Meta = { ...(m ? { dir: m[0], lead: fill(m[1], vars), amount: vars.amount } : {}), ...(who ? { personId, person: who.name } : {}), ...(vars.note ? { note: vars.note } : {}), ...(m ? { button: 'View details' } : {}) };
  const rows = ([['Reason', vars.reason], ['Wallet balance', vars.balance], ['Date', new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'], ['Reference', vars.ref]] as [string, string | undefined][]).filter(([, v]) => v) as [string, string][];
  await c.query('INSERT INTO notifications(user_id,kind,title,body,link,meta,push_pending) SELECT $1,$2,$3,$4,$5,$6, EXISTS (SELECT 1 FROM push_subscriptions WHERE user_id=$1)', [userId, kind, title, body, link ?? null, meta]);
  const u = await one(c, 'SELECT email, phone, email_verified_at FROM users WHERE id=$1', [userId]);
  if (t?.email ?? d[2]) await outbox(c, 'email', u.email, title, body, { live: kind === 'welcome' || !!u.email_verified_at, meta: { ...meta, link, ...(m ? { rows } : {}), ...(who?.photo ? { photo: who.photo } : {}) } });
  if (u.phone && (t?.sms ?? d[3])) await outbox(c, 'sms', u.phone, null, `${title}. ${body}`);
}
export const outbox = (c: Db, channel: 'email' | 'sms', to: string, subject: string | null, body: string, o: { live?: boolean; secret?: boolean; meta?: Meta; replyTo?: string } = {}) =>
  c.query('INSERT INTO message_outbox(channel,recipient,subject,body,status,secret,meta,reply_to) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [channel, to, subject, body, channel === 'email' && o.live && deliverable(to) ? 'queued' : 'held', !!o.secret, o.meta ?? {}, o.replyTo ?? null]);
export async function templates(c: Db) {
  const saved = Object.fromEntries((await many(c, 'SELECT * FROM notification_templates')).map(t => [t.kind, t]));
  return Object.entries(templateDefaults).map(([kind, d]) => saved[kind] ?? { kind, title: d[0], body: d[1], email: d[2], sms: d[3] });
}
