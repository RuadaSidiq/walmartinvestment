import { Router, type Request } from 'express';
import { z } from 'zod';
import { lock, many, one, pool, tx, type Db, type Tx } from './db.ts';
import { actor, amount, customerAuth, dateRange, hit, idemKey, like, page, parse, requirePin, requireProfile, text, uuid, Where } from './http.ts';
import { AppError, bad, conflict, missing } from './errors.ts';
import { ACC, balanceOf, insertTx, post, walletCode } from './ledger.ts';
import { getSetting, type SettingsMap } from './settings.ts';
import { limitsFor, requireAbility, requireRoom } from './limits.ts';
import { findPerson } from './people.ts';
import { report, sandbox } from './provider.ts';
import { audit } from './audit.ts';
import { notify } from './notify.ts';
import { fmt } from './money.ts';
import { sha256 } from './crypto.ts';
import { receiptPdf } from './pdf.ts';
import { requireConnected } from './access.ts';
import { BANK_DAYS, bankOf, businessDaysAfter, findBanks, validRouting } from './banks.ts';
import { phoneKey } from './phone.ts';

type FeeKey = keyof SettingsMap['fees'];
export async function feeFor(kind: FeeKey, amt: number, c: Db = pool) {
  const f = (await getSetting('fees', c))[kind];
  const v = f.flat + Math.round(amt * f.bps / 10000);
  return Math.min(f.cap ? Math.min(v, f.cap) : v, kind === 'deposit' ? amt - 1 : Infinity);
}
export async function requireMethod(kind: FeeKey) { if (!(await getSetting('methods'))[kind]) throw new AppError(409, 'method_off', 'This payment method is not available right now.'); }
/** Returns the earlier transaction when a request is replayed, and refuses a reused key with different contents. */
export async function replay(c: Tx, userId: string, key: string, hash: string) {
  await lock(c, 'user', userId); // also serialises limit checks for this customer
  const t = await one(c, 'SELECT * FROM transactions WHERE user_id=$1 AND idempotency_key=$2', [userId, key]);
  if (t && t.request_hash !== hash) throw conflict('That request key was already used for something else.', 'idempotency_mismatch');
  return t;
}
async function outgoingChecks(c: Tx, user: any, amt: number, account: string, confirmDuplicate: boolean, out: 'send' | 'withdraw' = 'send') {
  const l = await limitsFor(user, c), [perTx, daily, noun] = out === 'send' ? [l.perTx, l.daily, 'payment'] : [l.withdrawTx, l.withdrawDaily, 'withdrawal'];
  if (amt > perTx) throw new AppError(422, 'limit', `Your limit for one ${noun} is ${fmt(perTx)}.`);
  const s = await one(c, `SELECT coalesce(sum(amount) FILTER (WHERE created_at > now()-interval '24 hours'),0) used,
      count(*) FILTER (WHERE created_at > now()-interval '24 hours') times,
      count(*) FILTER (WHERE created_at > now()-interval '10 minutes') recent,
      count(*) FILTER (WHERE created_at > now()-interval '2 minutes' AND amount=$2 AND metadata->>'account'=$3) dup,
      count(*) FILTER (WHERE metadata->>'account'=$3) known
    FROM transactions WHERE user_id=$1 AND type ${out === 'send' ? "LIKE 'transfer%'" : "='withdrawal'"} AND status<>'failed'`, [user.id, amt, account]);
  if (s.used + amt > daily) throw new AppError(422, 'limit', `That goes over your 24-hour ${noun} limit of ${fmt(daily)}. You have ${fmt(Math.max(0, daily - s.used))} left.`);
  if (out === 'send' && s.times >= l.sendsPerDay) throw new AppError(422, 'limit', l.sendsPerDay ? `You can send ${l.sendsPerDay} ${l.sendsPerDay === 1 ? 'time' : 'times'} in 24 hours, and you have used ${l.sendsPerDay === 1 ? 'it' : 'them all'}.` : 'Sending is not available on your account.');
  if (s.recent >= 10) throw new AppError(429, 'velocity', 'Too many payments in a short time. Wait ten minutes and try again.');
  if (s.dup && !confirmDuplicate) throw conflict('You sent the same amount to this recipient moments ago. Confirm if you want to send it again.', 'possible_duplicate');
  const flags: [string, string][] = [];
  if (!s.known && amt >= 100_000) flags.push(['new_recipient_large', `${fmt(amt)} to a first-time recipient`]);
  if (s.recent >= 5) flags.push(['velocity', `${s.recent + 1} payments in ten minutes`]);
  return flags;
}
const flagAll = async (c: Tx, userId: string, txId: string, flags: [string, string][]) => { for (const [r, d] of flags) await c.query('INSERT INTO fraud_flags(user_id,transaction_id,rule,detail) VALUES ($1,$2,$3,$4)', [userId, txId, r, d]); };

const recipientShape = z.object({ method: z.enum(['internal', 'momo', 'bank']), account: z.string().max(200).default('').transform(s => s.replace(/\s/g, '')), to: z.string().uuid().optional(), institution: z.string().max(80).default(''), routing: z.string().max(20).default('').transform(s => s.replace(/\D/g, '')), recipient: z.string().trim().max(80).default('') });
const named = (r: { method: string; account: string; to?: string }) => r.account.length > 2 || (r.method === 'internal' && !!r.to), NAMED = { path: ['account'], message: 'Choose who to pay' };
type Recipient = { name: string; account: string; institution: string; routing?: string; userId?: string };
async function resolve(user: any, r: { method: 'internal' | 'momo' | 'bank'; account: string; institution: string; routing: string; recipient: string; to?: string }): Promise<Recipient> {
  if (r.method !== 'internal') await requireConnected(r.method);
  if (r.method !== 'internal') { const x = await sandbox.lookup(r.method, r); return { ...x, name: r.recipient || x.name, account: r.account }; }
  const u = r.to ? await findPerson(user.id, 'u.id=$1', r.to) : await findPerson(user.id, 'p.account_number=upper($1) OR u.email=lower($1) OR u.phone=$1', /^[+\d]/.test(r.account) ? phoneKey(r.account) : r.account);
  return { name: u.name, account: u.account_number, institution: '', userId: u.id };
}
const bankPart = (method: string, to: Recipient) => method === 'bank' ? { routing: to.routing ?? '', expectedBy: businessDaysAfter(new Date(), BANK_DAYS) } : {};
export const IN_TYPES = ['deposit', 'treasury_credit', 'payout', 'investment_refund', 'investment_exit'];
// The other person's picture, whichever side of the transfer the viewer is on.
const VIEW = `*, (SELECT photo FROM customer_profiles p WHERE p.user_id=transactions.counterparty_user_id) to_photo, (SELECT photo FROM customer_profiles p WHERE p.user_id=transactions.user_id) from_photo,
  (SELECT p.first_name||' '||p.last_name FROM customer_profiles p WHERE p.user_id=transactions.counterparty_user_id) to_name`;
export const txView = (t: any, me: string) => {
  const incoming = t.type === 'transfer_internal' ? t.user_id !== me : IN_TYPES.includes(t.type);
  const m = t.metadata;
  return { id: t.id, reference: t.reference, type: t.type, status: t.status, direction: incoming ? 'in' : 'out', amount: t.amount, fee: incoming && t.type === 'transfer_internal' ? 0 : t.fee,
    title: t.type === 'transfer_internal' ? (incoming ? m.senderName : t.to_name ?? m.accountName) : m.accountName ?? m.product ?? t.description, description: t.description, note: m.note,
    account: incoming ? undefined : m.account, institution: m.institution, routing: m.routing || undefined, toBank: 'expectedBy' in m || undefined, expectedBy: t.status === 'pending' ? m.expectedBy : undefined, failureReason: t.failure_reason, createdAt: t.created_at, completedAt: t.completed_at,
    person: t.type === 'transfer_internal' ? { id: incoming ? t.user_id : t.counterparty_user_id, photo: (incoming ? t.from_photo : t.to_photo) ?? null } : undefined };
};

export const walletRoutes = Router();
const r = walletRoutes;
r.use(customerAuth);
const visible = (me: string) => new Where().add(`(user_id=? OR (counterparty_user_id=? AND status='completed'))`, me, me);
r.get('/overview', async (req, res) => {
  const id = req.user.id;
  const inv = await one(pool, `SELECT coalesce(sum(principal) FILTER (WHERE status IN ('active','matured','pending_approval')),0) invested, coalesce(sum(paid_return),0) earned,
    coalesce(sum(accrued_return-paid_return) FILTER (WHERE status IN ('active','matured')),0) pending FROM investments WHERE user_id=$1`, [id]);
  const available = await balanceOf(pool, walletCode(id));
  // End-of-day wallet balance for the last 30 days, straight from the ledger.
  const history = await many(pool, `SELECT d::date AS day, coalesce((SELECT e.balance_after FROM ledger_entries e JOIN ledger_journals j ON j.id=e.journal_id
      WHERE e.account_id=w.ledger_account_id AND j.created_at < d + interval '1 day' ORDER BY e.id DESC LIMIT 1),0) AS value
    FROM wallets w, generate_series(current_date-29, current_date, interval '1 day') d WHERE w.user_id=$1 ORDER BY d`, [id]);
  const w = visible(id);
  res.json({ available, total: available + inv.invested, ...inv, history, recent: (await many(pool, `SELECT ${VIEW} FROM transactions ${w.sql} ORDER BY created_at DESC LIMIT 6`, w.params)).map(t => txView(t, id)) });
});
r.get('/transactions', async (req, res) => {
  const w = visible(req.user.id), q = req.query;
  if (q.status) w.add('status=?', q.status);
  if (q.type === 'transfer') w.add(`type LIKE 'transfer%'`); else if (q.type === 'investment') w.add(`(type LIKE 'investment%' OR type='payout')`); else if (q.type) w.add('type=?', q.type);
  if (q.q) w.add(`(reference ILIKE ? OR metadata->>'accountName' ILIKE ?)`, like(q.q), like(q.q));
  dateRange(req, w, 'created_at');
  const out = await page(req, VIEW, 'transactions', w, 'created_at DESC', 20);
  res.json({ ...out, rows: out.rows.map(t => txView(t, req.user.id)) });
});
async function mine(req: Request) {
  const w = visible(req.user.id).add('id=?', uuid(req.params.id));
  const t = await one(pool, `SELECT ${VIEW} FROM transactions ${w.sql}`, w.params);
  if (!t) throw missing('Transaction not found.');
  return t;
}
r.get('/transactions/:id', async (req, res) => res.json(txView(await mine(req), req.user.id)));
r.get('/transactions/:id/receipt.pdf', async (req, res) => receiptPdf(res, txView(await mine(req), req.user.id), req.user, (await getSetting('support')).email));
r.get('/banks', async (req, res) => { hit('banks:' + req.user.id, 240, 600); res.json({ rows: await findBanks(String(req.query.q ?? '').slice(0, 60)) }); });
r.get('/banks/:routing', (req, res) => { hit('banks:' + req.user.id, 240, 600); const n = String(req.params.routing); res.json({ valid: validRouting(n), name: validRouting(n) ? bankOf(n) : null }); });
r.get('/payment-options', async (_req, res) => { const { bank, momo } = await getSetting('access'); res.json({ connected: { bank, momo }, institutions: await getSetting('institutions'), methods: await getSetting('methods'), fees: await getSetting('fees') }); });

r.post('/transfers/resolve', async (req, res) => {
  hit('resolve:' + req.user.id, 30, 600); // stops walking the customer list
  const { userId: _, ...x } = await resolve(req.user, parse(recipientShape.refine(named, NAMED), req.body)); res.json(x);
});
r.post('/fees/quote', async (req, res) => {
  const d = parse(z.object({ kind: z.enum(['transfer_internal', 'transfer_momo', 'transfer_bank', 'withdrawal', 'deposit']), amount }), req.body);
  const fee = await feeFor(d.kind, d.amount);
  res.json({ amount: d.amount, fee, total: d.kind === 'deposit' ? d.amount - fee : d.amount + fee });
});
r.post('/transfers', requireProfile, async (req, res) => {
  const d = parse(recipientShape.extend({ amount, note: z.string().trim().max(140).default(''), pin: z.string(), saveAs: z.string().trim().max(60).default(''), confirmDuplicate: z.boolean().default(false) }).refine(named, NAMED), req.body);
  requireAbility(req.user, 'send');
  const key = idemKey(req), kind = `transfer_${d.method}` as FeeKey, hash = sha256(JSON.stringify([kind, d.to ?? d.account, d.institution, d.amount, d.routing, d.recipient]));
  await requireMethod(kind); if (d.method !== 'internal') await requireConnected(d.method);
  if (d.method === 'bank' && d.recipient.length < 2) throw new AppError(400, 'validation', 'Enter the name on the account.', { fields: { recipient: 'Enter the name on the account.' } });
  await requirePin(req.user.id, d.pin);
  const to = await resolve(req.user, d);
  const t = await tx(async c => {
    const again = await replay(c, req.user.id, key, hash); if (again) return again;
    const flags = await outgoingChecks(c, req.user, d.amount, to.account, d.confirmDuplicate);
    const fee = await feeFor(kind, d.amount, c), w = walletCode(req.user.id), internal = d.method === 'internal';
    const senderName = `${req.user.first_name} ${req.user.last_name}`;
    const t = await insertTx(c, { type: kind, kind: 'TRF', status: internal ? 'completed' : 'pending', userId: req.user.id, counterparty: to.userId, amount: d.amount, fee, idem: key, hash,
      description: internal ? 'Transfer' : `${d.method === 'momo' ? 'Mobile money' : 'Bank'} transfer`, provider: internal ? undefined : 'sandbox', metadata: { account: to.account, accountName: to.name, institution: to.institution, note: d.note, senderName, ...bankPart(d.method, to) } });
    if (internal) {
      await post(c, t.id, 'Internal transfer', [[w, 'D', d.amount + fee], [walletCode(to.userId!), 'C', d.amount], [ACC.fees, 'C', fee]]);
      await requireRoom(c, to.userId!, `${to.name} cannot receive that much right now.`);
      await notify(c, req.user.id, 'transfer_sent', { balance: fmt(await balanceOf(c, w)), amount: fmt(d.amount), to: to.name, ref: t.reference, note: d.note }, '/activity/' + t.id, to.userId!);
      await notify(c, to.userId!, 'transfer_received', { balance: fmt(await balanceOf(c, walletCode(to.userId!))), amount: fmt(d.amount), from: senderName, ref: t.reference, note: d.note }, '/activity/' + t.id, req.user.id);
    } else {
      await post(c, t.id, 'External payment sent to provider', [[w, 'D', d.amount + fee], [ACC.clearing, 'C', d.amount + fee]]);
      if (d.method === 'bank') await notify(c, req.user.id, 'transfer_waiting', { balance: fmt(await balanceOf(c, w)), amount: fmt(d.amount), to: to.name, bank: to.institution, date: t.metadata.expectedBy, ref: t.reference, note: d.note }, '/activity/' + t.id);
    }
    if (d.saveAs) await c.query('INSERT INTO beneficiaries(user_id,method,label,account,institution,account_name,routing) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING', [req.user.id, d.method, d.saveAs, to.account, to.institution, to.name, to.routing ?? '']);
    await flagAll(c, req.user.id, t.id, flags);
    await audit(c, actor(req), 'transfer.created', ['transaction', t.id], { reference: t.reference, amount: d.amount });
    return t;
  });
  const full = await one(pool, `SELECT ${VIEW} FROM transactions WHERE id=$1`, [t.id]);
  res.status(201).json({ ...txView(full, req.user.id), balance: await balanceOf(pool, walletCode(req.user.id)) });
});
r.post('/withdrawals', requireProfile, async (req, res) => {
  const d = parse(z.object({ method: z.enum(['momo', 'bank']), account: text(3, 40, 'Account').transform(s => s.replace(/\s/g, '')), institution: z.string().max(80), routing: recipientShape.shape.routing, amount, pin: z.string(), confirmDuplicate: z.boolean().default(false) }), req.body);
  const key = idemKey(req), hash = sha256(JSON.stringify(['withdrawal', d.method, d.account, d.institution, d.amount, d.routing]));
  await requireMethod('withdrawal'); requireAbility(req.user, 'withdraw'); await requireConnected(d.method);
  await requirePin(req.user.id, d.pin);
  const to = await resolve(req.user, { ...d, recipient: d.method === 'bank' ? `${req.user.first_name} ${req.user.last_name}` : '' });
  const t = await tx(async c => {
    const again = await replay(c, req.user.id, key, hash); if (again) return again;
    const flags = await outgoingChecks(c, req.user, d.amount, to.account, d.confirmDuplicate, 'withdraw');
    const fee = await feeFor('withdrawal', d.amount, c);
    const t = await insertTx(c, { type: 'withdrawal', kind: 'WDR', status: 'pending', userId: req.user.id, amount: d.amount, fee, idem: key, hash, provider: 'sandbox', description: 'Withdrawal', metadata: { account: to.account, accountName: to.name, institution: to.institution, ...bankPart(d.method, to) } });
    await post(c, t.id, 'Withdrawal sent to provider', [[walletCode(req.user.id), 'D', d.amount + fee], [ACC.clearing, 'C', d.amount + fee]]);
    await flagAll(c, req.user.id, t.id, flags);
    await audit(c, actor(req), 'withdrawal.created', ['transaction', t.id], { reference: t.reference, amount: d.amount });
    return t;
  });
  res.status(201).json(txView(t, req.user.id));
});
r.post('/deposits', requireProfile, async (req, res) => {
  const d = parse(z.object({ method: z.enum(['momo', 'bank']), amount: amount.max(10_000_000, 'Deposits are capped at $100,000') }), req.body);
  await requireMethod('deposit'); requireAbility(req.user, 'deposit'); await requireConnected(d.method);
  const key = idemKey(req), hash = sha256(JSON.stringify(['deposit', d.method, d.amount]));
  const t = await tx(async c => {
    const again = await replay(c, req.user.id, key, hash); if (again) return again;
    const { n: open, total: waiting } = await one(c, `SELECT count(*) n, coalesce(sum(amount-fee),0) total FROM transactions WHERE user_id=$1 AND type='deposit' AND status='pending'`, [req.user.id]);
    if (open >= 5) throw conflict('Finish or cancel your pending deposits first.');
    await requireRoom(c, req.user.id, 'That would take you over the most your account can hold.', waiting + d.amount);
    const t = await insertTx(c, { type: 'deposit', kind: 'DEP', status: 'pending', userId: req.user.id, amount: d.amount, fee: await feeFor('deposit', d.amount, c), idem: key, hash, provider: 'sandbox', description: d.method === 'momo' ? 'Mobile money deposit' : 'Bank deposit' });
    await audit(c, actor(req), 'deposit.created', ['transaction', t.id], { reference: t.reference, amount: d.amount });
    return t;
  });
  res.status(201).json(txView(t, req.user.id));
});
/** A deposit completes only when the provider reports it. The customer can do no more than give up waiting. */
r.post('/deposits/:id/cancel', async (req, res) => {
  const t = await one(pool, `SELECT * FROM transactions WHERE id=$1 AND user_id=$2 AND type='deposit'`, [uuid(req.params.id), req.user.id]);
  if (!t) throw missing('Deposit not found.');
  if (t.status !== 'pending') throw conflict('This deposit is already ' + t.status + '.');
  await report(t, 'failed', 'Cancelled');
  res.json(txView(await one(pool, 'SELECT * FROM transactions WHERE id=$1', [t.id]), req.user.id));
});
r.get('/beneficiaries', async (req, res) => res.json({ rows: await many(pool, 'SELECT id, method, label, account, institution, account_name, routing FROM beneficiaries WHERE user_id=$1 ORDER BY label', [req.user.id]) }));
r.post('/beneficiaries', async (req, res) => {
  const d = parse(recipientShape.extend({ label: text(1, 60, 'Name') }).refine(named, NAMED), req.body), to = await resolve(req.user, d);
  const b = await pool.query('INSERT INTO beneficiaries(user_id,method,label,account,institution,account_name,routing) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING', [req.user.id, d.method, d.label, to.account, to.institution, to.name, to.routing ?? '']);
  if (!b.rowCount) throw conflict('You already saved this recipient.');
  res.status(201).json({ ok: true });
});
r.delete('/beneficiaries/:id', async (req, res) => { await pool.query('DELETE FROM beneficiaries WHERE id=$1 AND user_id=$2', [uuid(req.params.id), req.user.id]); res.json({ ok: true }); });
