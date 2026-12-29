import { many, one, type Db } from './db.ts';
import { BRAND } from './brand.ts';
import { deliverable, type Meta } from './email.ts';
type T = [title: string, body: string, email: boolean, sms: boolean];
/** Short words for the app and the phone. The emails say more, in MAIL below. Wording an administrator saves in Settings is used for both. */
export const templateDefaults: Record<string, T> = {
  welcome: ['Welcome to {brand}, {name}', 'Thank you for opening an account with us.', true, false],
  kyc_approved: ['Your account is ready', 'Your account is approved. You can now send money and invest.', true, true],
  kyc_rejected: ['Your details need a change', '{reason}. Please update your details and send them again.', true, true],
  deposit: ['Your deposit of {amount} has arrived', 'The money is available in your wallet.', true, false],
  deposit_failed: ['Your deposit was not completed', 'Nothing was added to your wallet. You can try again.', true, false],
  withdrawal: ['Your withdrawal of {amount} is complete', 'It was paid to {to}.', true, true],
  transfer_sent: ['You sent {amount} to {to}', 'Your transfer is complete.', true, false],
  transfer_waiting: ['Transfer initiated: {amount} to {to}', 'Transfers to other banks can take up to 7 business days. If it cannot be completed, the money returns to your wallet.', true, false],
  transfer_paid: ['Your transfer to {to} has been paid', '{amount} was paid. Bank confirmation: {confirmation}.', true, false],
  transfer_received: ['{from} sent you {amount}', 'The money is available in your wallet.', true, true],
  transfer_failed: ['Your transfer to {to} was not completed', 'The amount and the fee are back in your wallet.', true, true],
  funds_received: ['You received {amount}', 'The money is available in your wallet.', true, true],
  funds_removed: ['{amount} was deducted from your wallet', 'Our team made this adjustment. Contact support if you have a question.', true, true],
  opportunity: ['New plan: {product}', 'A new investment plan is open. Please read its terms and risks before you invest.', false, false],
  investment_confirmed: ['You invested {amount}', 'Your investment in {product} is active. It matures on {date}.', true, false],
  investment_pending: ['Your investment is under review', 'The amount is set aside while we review your application for {product}.', true, false],
  investment_rejected: ['Your investment was not approved', 'The full amount is back in your wallet.', true, true],
  investment_exit: ['Your early withdrawal is complete', 'The money from {product} is back in your wallet.', true, false],
  maturity_soon: ['{product} matures soon', 'Your investment matures on {date}.', true, false],
  payout: ['{product} paid you {amount}', 'The money is available in your wallet.', true, true],
  payout_failed: ['Your payout is delayed', 'A payout from {product} has not been completed yet. Our team is working on it.', true, false],
  account_changed: ['Your account was updated', '{event}', true, false],
  admin_message: ['{title}', '{message}', true, false],
  info_request: ['{title}', '{message}', true, false],
  support_reply: ['Support replied to you', '{message}', true, false],
  security: ['Security notice', '{event}. If this was not you, contact support.', true, true],
};
const ASK = 'If you have any questions, simply reply to this email.';
/** The emails: subject, letter, and what the button says. A greeting and a sign-off are added around the letter. */
const MAIL: Record<string, [subject: string, body: string, button?: string]> = {
  welcome: ['Welcome to {brand}, {name}', 'Thank you for opening an account with us. We are glad to have you.\n\nTo get started, confirm your email address, add your details and create your PIN. It takes a few minutes, and you can continue where you left off at any time.', 'Continue setting up'],
  kyc_approved: ['Your {brand} account is ready', 'Good news: we have reviewed your details and your account is approved.\n\nYou can now send money, receive payments and invest. Your account number is {account}. Share it with anyone who wants to pay you.', 'Go to my account'],
  kyc_rejected: ['Action needed: please update your {brand} details', 'Thank you for sending us your details. We could not approve your account yet, for the following reason:\n\n{reason}\n\nPlease update your details and send them again. We will then review your account again.', 'Update my details'],
  deposit: ['Your deposit of {amount} has arrived', 'Your deposit is complete, and the money is now available in your wallet.'],
  deposit_failed: ['Your deposit of {amount} was not completed', 'We could not complete your deposit, so nothing was added to your wallet. You are welcome to try again.\n\nIf the money has left your bank account, please reply to this email with the reference below so we can look into it.'],
  withdrawal: ['Your withdrawal of {amount} is complete', 'Your withdrawal has been paid to {to}. The details are below for your records.'],
  transfer_sent: ['You sent {amount} to {to}', 'Your transfer is complete, and the money is now in {to}\u2019s wallet. The details are below for your records.'],
  transfer_waiting: ['Your transfer of {amount} to {to} is being processed', 'We have received your request to send {amount} to {to} at {bank}.\n\nTransfers to other banks can take up to 7 business days to arrive. We will email you when it has been paid. If it cannot be completed, the amount and the fee will be returned to your wallet.'],
  transfer_paid: ['Your transfer of {amount} to {to} has been paid', 'Your transfer to {to} has been paid. The bank confirmation number is below. Please keep it for your records.'],
  transfer_received: ['{from} sent you {amount}', 'You have received a payment from {from}. The money is available in your wallet now.'],
  transfer_failed: ['Your transfer of {amount} to {to} was not completed', 'We are sorry, but your transfer to {to} could not be completed. The amount and the fee have been returned to your wallet.\n\nPlease check the recipient\u2019s details before you try again. ' + ASK],
  funds_received: ['You have received {amount}', '{amount} has been added to your {brand} wallet and is available to use now.'],
  funds_removed: ['{amount} has been deducted from your wallet', 'We have made an adjustment to your {brand} wallet. The reason and the details are below.\n\n' + ASK],
  opportunity: ['A new investment plan is open: {product}', '{product} is now open for investment. Please read its terms and risks carefully before you decide.', 'View the plan'],
  investment_confirmed: ['Your investment of {amount} is confirmed', 'Your investment in {product} is now active and matures on {date}. You can follow its progress in your portfolio.', 'View my investment'],
  investment_pending: ['We are reviewing your investment', 'Thank you for applying to invest in {product}. The amount has been set aside in your account while we review your application.\n\nWe will email you when a decision has been made.', 'View my application'],
  investment_rejected: ['Your investment application was not approved', 'Thank you for your interest in {product}. We are unable to approve your application this time, and the full amount has been returned to your wallet.\n\n' + ASK],
  investment_exit: ['Your early withdrawal is complete', 'Your early withdrawal from {product} is complete, and the money has been returned to your wallet.'],
  maturity_soon: ['Your investment in {product} matures soon', 'Your investment in {product} matures on {date}. You can review the details in your portfolio at any time.', 'View my investment'],
  payout: ['You have received a payout of {amount}', 'You have received a payout from your investment in {product}. The money is available in your wallet now.'],
  payout_failed: ['Your payout from {product} is delayed', 'Your payout from {product} has not been completed yet. We are sorry for the delay. Our team is working on it, and you do not need to do anything.\n\n' + ASK, 'View my investment'],
  account_changed: ['An update to your {brand} account', '{event}\n\n' + ASK, 'View my account'],
  info_request: ['We need some information from you', 'To continue looking after your {brand} account, we need the following from you.\n\n{title}\n{message}\n\nPlease sign in to send it. You can type your answer or upload a photo or PDF. To keep your information safe, please do not send it by email.', 'Send my answer'],
  support_reply: ['A reply from {brand} support', '{message}', 'View my messages'],
  security: ['Security notice for your {brand} account', '{event}.\n\nIf you were expecting this, there is nothing you need to do. If not, please contact us right away so we can help protect your account.', 'Review my account'],
};
/** Notices about money show the amount large, with who it came from or went to. */
const MONEY: Record<string, [NonNullable<Meta['dir']>, string]> = {
  deposit: ['in', 'Added to your wallet'], deposit_failed: ['fail', 'Not completed'], withdrawal: ['out', 'Withdrawn'], transfer_sent: ['out', 'Sent to {to}'], transfer_waiting: ['out', 'Processing, to {to}'], transfer_paid: ['out', 'Paid to {to}'], transfer_received: ['in', 'Received from {from}'],
  transfer_failed: ['fail', 'Not completed'], funds_received: ['in', 'You received'], funds_removed: ['out', 'Deducted from your wallet'], investment_confirmed: ['out', 'Invested in {product}'],
  investment_pending: ['out', 'Set aside for {product}'], investment_rejected: ['in', 'Back in your wallet'], investment_exit: ['in', 'Back from {product}'], payout: ['in', 'Payout from {product}'],
};
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '').replace(/([.!?])\.(?=\s|$)/g, '$1'); // "Ama M." at the end of a sentence
/** Tells a customer in the app, on their phone, and by email once they have confirmed the address. `personId` puts a face on it. */
export async function notify(c: Db, userId: string, kind: keyof typeof templateDefaults | string, given: Record<string, string> = {}, link?: string, personId?: string) {
  const u = await one(c, 'SELECT u.email, u.phone, u.email_verified_at, p.first_name, p.account_number FROM users u JOIN customer_profiles p ON p.user_id=u.id WHERE u.id=$1', [userId]);
  const vars: Record<string, string> = { brand: BRAND, account: u.account_number, ...given, ...(/^\d{4}-\d\d-\d\d$/.test(given.date ?? '') ? { date: new Date(given.date).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' }) } : {}) };
  const t = await one(c, 'SELECT * FROM notification_templates WHERE kind=$1', [kind]), d = templateDefaults[kind], m = MONEY[kind], mail = t ? undefined : MAIL[kind];
  const title = fill(t?.title ?? d[0], vars), body = fill(t?.body ?? d[1], vars), who = personId && await one(c, `SELECT first_name||' '||last_name AS name, photo FROM customer_profiles WHERE user_id=$1`, [personId]);
  const meta: Meta = { ...(m ? { dir: m[0], lead: fill(m[1], vars), amount: vars.amount } : {}), ...(who ? { personId, person: who.name } : {}), ...(vars.note ? { note: vars.note } : {}), ...(m ? { button: 'View details' } : {}) };
  const rows = ([['From', vars.from], ['To', kind.startsWith('deposit') ? '' : vars.to], ['Bank', vars.bank], ['Plan', vars.product], ['Reason', vars.reason], ['Bank confirmation', vars.confirmation], ['Date', new Date().toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'], ['Reference', vars.ref], ['Wallet balance', vars.balance]] as [string, string | undefined][]).filter(([, v]) => v) as [string, string][];
  await c.query('INSERT INTO notifications(user_id,kind,title,body,link,meta,push_pending) SELECT $1,$2,$3,$4,$5,$6, EXISTS (SELECT 1 FROM push_subscriptions WHERE user_id=$1)', [userId, kind, title, body, link ?? null, meta]);
  if (t?.email ?? d[2]) await outbox(c, 'email', u.email, mail ? fill(mail[0], vars) : title, mail ? fill(mail[1], vars) : body, { live: kind === 'welcome' || !!u.email_verified_at, meta: { ...meta, hi: u.first_name, link, ...(mail?.[2] ? { button: mail[2] } : {}), ...(m ? { rows } : {}), ...(who?.photo ? { photo: who.photo } : {}) } });
  if (u.phone && (t?.sms ?? d[3])) await outbox(c, 'sms', u.phone, null, `${title}. ${body}`);
}
export const outbox = (c: Db, channel: 'email' | 'sms', to: string, subject: string | null, body: string, o: { live?: boolean; secret?: boolean; meta?: Meta; replyTo?: string } = {}) =>
  c.query('INSERT INTO message_outbox(channel,recipient,subject,body,status,secret,meta,reply_to) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [channel, to, subject, body, channel === 'email' && o.live && deliverable(to) ? 'queued' : 'held', !!o.secret, o.meta ?? {}, o.replyTo ?? null]);
export async function templates(c: Db) {
  const saved = Object.fromEntries((await many(c, 'SELECT * FROM notification_templates')).map(t => [t.kind, t]));
  return Object.entries(templateDefaults).map(([kind, d]) => saved[kind] ?? { kind, title: d[0], body: d[1], email: d[2], sms: d[3] });
}
