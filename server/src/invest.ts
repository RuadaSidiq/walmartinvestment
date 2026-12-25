import { Router } from 'express';
import { z } from 'zod';
import { lock, many, one, pool, tx, type Db, type Tx } from './db.ts';
import { actor, amount, customerAuth, idemKey, parse, requirePin, requireProfile, uuid } from './http.ts';
import { AppError, bad, conflict, missing } from './errors.ts';
import { ACC, insertTx, newRef, post, walletCode } from './ledger.ts';
import { buildSchedule, daysBetween } from './calc.ts';
import { businessDate, getSetting } from './settings.ts';
import { replay } from './wallet.ts';
import { requireAbility } from './limits.ts';
import { audit } from './audit.ts';
import { notify } from './notify.ts';
import { fmt } from './money.ts';
import { sha256 } from './crypto.ts';
import { accrue } from './returns.ts';

export const TAKEN = `(SELECT coalesce(sum(i.principal),0) FROM investments i WHERE i.product_id=p.id AND i.status IN ('pending_approval','active','matured'))`;
export const PRODUCT = `p.id, p.status, v.id version_id, v.version, v.name, v.description, v.image_id, v.product_type, v.min_amount, v.max_amount, v.capacity, v.method, v.rate_bps, v.fixed_return,
  v.duration_value, v.duration_unit, v.frequency, v.start_date, v.maturity_date, v.early_exit_allowed, v.early_exit_min_days, v.early_exit_fee_bps, v.risk, v.terms, v.requires_approval, v.auto_payout, c.name category, c.id category_id`;
const FROM = 'investment_products p JOIN investment_product_versions v ON v.id=p.current_version_id JOIN investment_categories c ON c.id=v.category_id';
const getProduct = async (c: Db, id: string) => {
  const p = await one(c, `SELECT ${PRODUCT}, ${TAKEN} taken FROM ${FROM} WHERE p.id=$1 AND p.status IN ('published','paused')`, [id]);
  if (!p) throw missing('This opportunity is no longer available.');
  return { ...p, available: Math.max(0, p.capacity - p.taken) };
};
function checkAmount(p: any, amt: number) {
  if (amt < p.min_amount) throw bad(`The minimum is ${fmt(p.min_amount)}.`);
  if (amt > p.max_amount) throw bad(`The maximum is ${fmt(p.max_amount)}.`);
  if (amt > p.available) throw new AppError(422, 'capacity', p.available ? `Only ${fmt(p.available)} is left in this opportunity.` : 'This opportunity is full.');
}
/** Moves money out of hold/wallet into principal and writes the schedule. */
export async function activate(c: Tx, inv: any, v: any, today: string) {
  const s = buildSchedule(inv.principal, v, today);
  await c.query(`UPDATE investments SET status='active', start_date=$2, maturity_date=$3, projected_return=$4 WHERE id=$1`, [inv.id, s.start, s.end, s.total]);
  for (const l of s.lines) await c.query('INSERT INTO investment_schedules(investment_id,seq,period_start,due_date,return_amount,principal_amount) VALUES ($1,$2,$3,$4,$5,$6)', [inv.id, l.seq, l.period_start, l.due_date, l.return_amount, l.principal_amount]);
  await notify(c, inv.user_id, 'investment_confirmed', { amount: fmt(inv.principal), product: v.name, date: s.end }, '/portfolio/' + inv.id);
}
export async function createInvestment(c: Tx, user: any, p: any, amt: number, today: string, extra: { idem?: string; hash?: string } = {}) {
  const s = buildSchedule(amt, p, today), status = p.requires_approval ? 'pending_approval' : 'active';
  const inv = await one(c, `INSERT INTO investments(reference,user_id,product_id,version_id,principal,projected_return,status,terms_accepted_at) VALUES ($1,$2,$3,$4,$5,$6,$7,now()) RETURNING *`,
    [newRef('INV'), user.id, p.id, p.version_id, amt, s.total, 'pending_approval']);
  const t = await insertTx(c, { type: 'investment', kind: 'IVT', status: 'completed', userId: user.id, amount: amt, description: 'Investment', metadata: { product: p.name, investmentId: inv.id }, ...extra });
  await post(c, t.id, `Investment ${inv.reference}`, [[walletCode(user.id), 'D', amt], [status === 'active' ? ACC.principal : ACC.held, 'C', amt]]);
  if (status === 'active') await activate(c, inv, p, today);
  else await notify(c, user.id, 'investment_pending', { amount: fmt(amt), product: p.name }, '/portfolio/' + inv.id);
  return { id: inv.id, t };
}
/** Restores an investment row with the exact terms the customer accepted. */
export const INVESTMENT = `i.id, i.reference, i.user_id, i.product_id, i.version_id, i.principal, i.projected_return, i.accrued_return, i.paid_return, i.status, i.status_note, i.start_date, i.maturity_date, i.terms_accepted_at, i.created_at, i.closed_at,
  v.version, v.name product, v.image_id, v.method, v.rate_bps, v.fixed_return, v.duration_value, v.duration_unit, v.frequency, v.risk, v.terms, v.early_exit_allowed, v.early_exit_min_days, v.early_exit_fee_bps, v.auto_payout, v.requires_approval, c.name category`;
export const INVESTMENT_FROM = 'investments i JOIN investment_product_versions v ON v.id=i.version_id JOIN investment_categories c ON c.id=v.category_id';
export async function investmentDetail(c: Db, id: string, userId?: string) {
  const i = await one(c, `SELECT ${INVESTMENT} FROM ${INVESTMENT_FROM} WHERE i.id=$1 ${userId ? 'AND i.user_id=$2' : ''}`, userId ? [id, userId] : [id]);
  if (!i) throw missing('Investment not found.');
  return { ...i,
    schedule: await many(c, 'SELECT seq, period_start, due_date, return_amount, principal_amount, status FROM investment_schedules WHERE investment_id=$1 ORDER BY seq', [id]),
    payouts: await many(c, 'SELECT id, reference, due_date, return_amount, principal_amount, status, paid_at, transaction_id FROM payouts WHERE investment_id=$1 ORDER BY due_date', [id]),
    transactions: await many(c, `SELECT id, reference, type, amount, status, created_at FROM transactions WHERE metadata->>'investmentId'=$1 ORDER BY created_at`, [id]) };
}

/** What anyone may see before signing up. */
export const publicProducts = () => many(pool, `SELECT p.id, v.name, v.description, v.image_id, v.method, v.rate_bps, v.fixed_return, v.duration_value, v.duration_unit, v.maturity_date, v.frequency, v.min_amount, v.capacity, v.risk, ${TAKEN} taken FROM ${FROM} WHERE p.status='published' ORDER BY p.created_at LIMIT 12`);

export const investRoutes = Router();
const r = investRoutes;
r.use(customerAuth);
r.get('/categories', async (_q, res) => res.json({ rows: await many(pool, 'SELECT id, name, description FROM investment_categories WHERE NOT archived ORDER BY name') }));
r.get('/products', async (_q, res) => {
  const rows = await many(pool, `SELECT ${PRODUCT}, ${TAKEN} taken FROM ${FROM} WHERE p.status IN ('published','paused') ORDER BY p.created_at DESC`);
  res.json({ rows: rows.map(p => ({ ...p, available: Math.max(0, p.capacity - p.taken) })) });
});
r.get('/products/:id', async (req, res) => res.json(await getProduct(pool, uuid(req.params.id))));
r.post('/products/:id/calculate', async (req, res) => {
  const p = await getProduct(pool, uuid(req.params.id)), d = parse(z.object({ amount }), req.body);
  checkAmount(p, d.amount);
  res.json({ principal: d.amount, ...buildSchedule(d.amount, p, await businessDate()) });
});
r.post('/investments', requireProfile, async (req, res) => {
  const d = parse(z.object({ productId: z.string().uuid(), versionId: z.string().uuid(), amount, acceptTerms: z.literal(true, 'Accept the terms and risks to continue'), pin: z.string() }), req.body);
  const key = idemKey(req), hash = sha256(JSON.stringify(['investment', d.productId, d.versionId, d.amount]));
  if ((await getSetting('kyc')).requiredForInvesting && req.user.kyc_status !== 'approved') throw new AppError(403, 'kyc_required', 'Complete identity verification before you invest.');
  requireAbility(req.user, 'invest');
  await requirePin(req.user.id, d.pin);
  const id = await tx(async c => {
    const again = await replay(c, req.user.id, key, hash); if (again) return again.metadata.investmentId;
    await lock(c, 'product', d.productId); // capacity
    const p = await getProduct(c, d.productId), today = await businessDate(c);
    if (p.status !== 'published') throw conflict('New investments in this opportunity are paused.');
    if (p.version_id !== d.versionId) throw conflict('The terms of this opportunity just changed. Review them again.', 'terms_changed');
    if (p.maturity_date && p.maturity_date <= today) throw conflict('This opportunity has closed.');
    checkAmount(p, d.amount);
    const { id, t } = await createInvestment(c, req.user, p, d.amount, today, { idem: key, hash });
    await audit(c, actor(req), 'investment.created', ['investment', id], { amount: d.amount, version: p.version, reference: t.reference });
    return id;
  });
  res.status(201).json(await investmentDetail(pool, id, req.user.id));
});
r.get('/portfolio', async (req, res) => {
  const me = req.user.id;
  const s = await one(pool, `SELECT coalesce(sum(principal) FILTER (WHERE status IN ('active','matured','pending_approval')),0) invested, coalesce(sum(paid_return),0) earned,
    coalesce(sum(projected_return-paid_return) FILTER (WHERE status IN ('active','matured')),0) expected, coalesce(sum(accrued_return-paid_return) FILTER (WHERE status IN ('active','matured')),0) accrued,
    count(*) FILTER (WHERE status='active') active FROM investments WHERE user_id=$1`, [me]);
  res.json({ summary: s, today: await businessDate(),
    investments: await many(pool, `SELECT ${INVESTMENT} FROM ${INVESTMENT_FROM} WHERE i.user_id=$1 ORDER BY i.created_at DESC`, [me]),
    payouts: await many(pool, `SELECT y.id, y.reference, y.due_date, y.return_amount, y.principal_amount, y.status, y.paid_at, y.investment_id, v.name product FROM payouts y JOIN investments i ON i.id=y.investment_id JOIN investment_product_versions v ON v.id=i.version_id WHERE y.user_id=$1 ORDER BY y.due_date DESC LIMIT 100`, [me]),
    upcoming: await many(pool, `SELECT s.due_date, s.return_amount, s.principal_amount, i.id investment_id, v.name product FROM investment_schedules s JOIN investments i ON i.id=s.investment_id JOIN investment_product_versions v ON v.id=i.version_id WHERE i.user_id=$1 AND i.status='active' AND s.status='scheduled' ORDER BY s.due_date LIMIT 12`, [me]) });
});
async function exitQuote(c: Db, i: any) {
  if (i.status !== 'active') throw conflict('Only active investments can be withdrawn early.');
  if (!i.early_exit_allowed) throw conflict('The terms you accepted do not allow early withdrawal.');
  const today = await businessDate(c), held = Math.max(0, daysBetween(i.start_date, today));
  if (held < i.early_exit_min_days) throw conflict(`Early withdrawal opens after ${i.early_exit_min_days} days. You have held this for ${held}.`);
  if (await one(c, `SELECT 1 FROM payouts WHERE investment_id=$1 AND status<>'paid'`, [i.id])) throw conflict('A payout is still being processed. Try again once it is paid.');
  if (await one(c, `SELECT 1 FROM investment_schedules WHERE investment_id=$1 AND status='scheduled' AND due_date<=$2`, [i.id, today])) throw conflict('A payment is due on this investment and is being prepared. Try again shortly.');
  const fee = Math.round(i.principal * i.early_exit_fee_bps / 10000);
  return { principal: i.principal, fee, forfeited: i.accrued_return - i.paid_return, receive: i.principal - fee };
}
r.get('/investments/:id', async (req, res) => {
  const i = await investmentDetail(pool, uuid(req.params.id), req.user.id);
  let exit: any; try { exit = await exitQuote(pool, i); } catch (e: any) { exit = { unavailable: e.message }; }
  res.json({ ...i, exit, today: await businessDate() });
});
r.post('/investments/:id/exit', async (req, res) => {
  const id = uuid(req.params.id);
  await requirePin(req.user.id, String(req.body?.pin ?? ''));
  await tx(async c => {
    await lock(c, 'investment', id);
    const i = await investmentDetail(c, id, req.user.id);
    await accrue(c, id, await businessDate(c));
    const q = await exitQuote(c, { ...i, ...(await one(c, 'SELECT accrued_return, paid_return FROM investments WHERE id=$1', [id])) });
    if (q.receive <= 0) throw conflict('The fee would use up the whole amount.');
    const t = await insertTx(c, { type: 'investment_exit', kind: 'EXT', status: 'completed', userId: req.user.id, amount: q.receive, fee: q.fee, description: 'Early withdrawal', metadata: { product: i.product, investmentId: id, forfeited: q.forfeited } });
    await post(c, t.id, `Early withdrawal ${i.reference}`, [[ACC.principal, 'D', q.principal], [walletCode(req.user.id), 'C', q.receive], [ACC.exitFees, 'C', q.fee], [ACC.accrued, 'D', q.forfeited], [ACC.returnsExpense, 'C', q.forfeited]]);
    await c.query(`UPDATE investments SET status='exited', accrued_return=paid_return, closed_at=now() WHERE id=$1`, [id]);
    await c.query(`UPDATE investment_schedules SET status='cancelled' WHERE investment_id=$1 AND status='scheduled'`, [id]);
    await notify(c, req.user.id, 'investment_exit', { amount: fmt(q.receive), product: i.product }, '/portfolio/' + id);
    await audit(c, actor(req), 'investment.exited', ['investment', id], q);
  });
  res.json({ ok: true });
});
