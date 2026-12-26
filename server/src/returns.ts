import { lock, many, one, pool, tx, type Tx } from './db.ts';
import { AppError, conflict, denied, missing } from './errors.ts';
import { ACC, insertTx, newRef, poolCode, post, walletCode } from './ledger.ts';
import { accruedTo, addDays } from './calc.ts';
import { businessDate, getSetting, needsSecond } from './settings.ts';
import { audit, SYSTEM, type Actor } from './audit.ts';
import { notify } from './notify.ts';
import { fmt } from './money.ts';

/** Brings one investment's accrued return up to `today`. Running it twice for a day adds nothing. */
export async function accrue(c: Tx, id: string, today: string) {
  const i = await one(c, `SELECT * FROM investments WHERE id=$1 AND status='active' FOR UPDATE`, [id]);
  if (!i) return 0;
  const lines = await many(c, 'SELECT * FROM investment_schedules WHERE investment_id=$1 ORDER BY seq', [id]);
  const delta = accruedTo(lines, today) - i.accrued_return;
  if (delta <= 0) return 0;
  await c.query('INSERT INTO accrued_returns(investment_id,as_of,amount) VALUES ($1,$2,$3)', [id, today, delta]);
  await c.query('UPDATE investments SET accrued_return=accrued_return+$2 WHERE id=$1', [id, delta]);
  await post(c, null, `Accrual ${i.reference} to ${today}`, [[ACC.returnsExpense, 'D', delta], [ACC.accrued, 'C', delta]]);
  return delta;
}
/** Accrues, raises payouts that fell due and pays the automatic ones. Each investment is its own transaction. */
export async function runReturns(by: Actor = SYSTEM) {
  const today = await businessDate(), threshold = (await getSetting('approvals')).payoutThreshold;
  const sum = { date: today, investments: 0, accrued: 0, payoutsCreated: 0, payoutsPaid: 0, errors: 0 };
  for (const { id } of await many(pool, `SELECT id FROM investments WHERE status='active' AND start_date<=$1 ORDER BY id`, [today])) {
    try {
      const auto = await tx(async c => {
        await lock(c, 'investment', id);
        sum.accrued += await accrue(c, id, today); sum.investments++;
        const i = await one(c, `SELECT i.*, v.auto_payout, v.name product FROM investments i JOIN investment_product_versions v ON v.id=i.version_id WHERE i.id=$1`, [id]);
        if (i.status !== 'active') return [];
        const autoIds: string[] = [];
        for (const s of await many(c, `SELECT * FROM investment_schedules WHERE investment_id=$1 AND status='scheduled' AND due_date<=$2 ORDER BY seq`, [id, today])) {
          const total = s.return_amount + s.principal_amount, automatic = i.auto_payout && total < threshold && total > 0;
          await c.query(`UPDATE investment_schedules SET status=$2 WHERE id=$1`, [s.id, total ? 'due' : 'paid']);
          if (total) {
            const p = await one(c, `INSERT INTO payouts(reference,investment_id,schedule_id,user_id,return_amount,principal_amount,due_date,status,automatic) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
              [newRef('PAY'), id, s.id, i.user_id, s.return_amount, s.principal_amount, s.due_date, automatic ? 'approved' : 'awaiting_approval', automatic]);
            sum.payoutsCreated++; if (automatic) autoIds.push(p.id);
          }
          if (s.principal_amount) await c.query(`UPDATE investments SET status='matured' WHERE id=$1`, [id]);
        }
        if (i.maturity_date > today && i.maturity_date <= addDays(today, 7) && !await one(c, `SELECT 1 FROM notifications WHERE user_id=$1 AND kind='maturity_soon' AND link=$2`, [i.user_id, '/portfolio/' + id]))
          await notify(c, i.user_id, 'maturity_soon', { product: i.product, date: i.maturity_date }, '/portfolio/' + id);
        return autoIds;
      });
      for (const p of auto) if ((await releasePayout(p, by)).status === 'paid') sum.payoutsPaid++;
    } catch (e) { sum.errors++; console.error('returns', id, e); }
  }
  await audit(pool, by, 'returns.calculated', undefined, sum);
  return sum;
}
const get = async (c: Tx, id: string) => {
  const p = await one(c, `SELECT y.*, i.reference inv_ref, i.product_id, v.name product FROM payouts y JOIN investments i ON i.id=y.investment_id JOIN investment_product_versions v ON v.id=i.version_id WHERE y.id=$1 FOR UPDATE OF y`, [id]);
  if (!p) throw missing('Payout not found.'); return p;
};
export async function approvePayout(id: string, by: Actor) {
  await tx(async c => {
    const p = await get(c, id);
    if (p.status !== 'awaiting_approval') throw conflict('This payout is already ' + p.status.replace('_', ' ') + '.');
    await c.query(`UPDATE payouts SET status='approved', approved_by=$2, approved_at=now() WHERE id=$1`, [id, by.id]);
    await audit(c, by, 'payout.approved', ['payout', id], { reference: p.reference, amount: p.return_amount + p.principal_amount });
  });
}
export async function releasePayout(id: string, by: Actor): Promise<{ status: string; reason?: string }> {
  try {
    return await tx(async c => {
      const p = await get(c, id), total = p.return_amount + p.principal_amount;
      if (p.status === 'paid') return { status: 'already_paid' };
      if (!['approved', 'failed'].includes(p.status)) throw conflict('Approve this payout before releasing it.');
      if (by.type === 'admin' && p.approved_by === by.id && await needsSecond(c, by.id!, total, 'payoutThreshold')) throw denied(`Payouts of ${fmt((await getSetting('approvals', c)).payoutThreshold)} or more must be released by someone other than the approver.`);
      const t = await insertTx(c, { type: 'payout', kind: 'RET', status: 'completed', userId: p.user_id, amount: total, admin: by.type === 'admin' ? by.id : null,
        description: p.principal_amount ? 'Maturity payout' : 'Return payout', metadata: { product: p.product, investmentId: p.investment_id, payout: p.reference, returnAmount: p.return_amount, principalAmount: p.principal_amount } });
      // Returns are only paid out of money that was funded for this product.
      await post(c, t.id, `Payout ${p.reference}`, [[ACC.accrued, 'D', p.return_amount], [ACC.principal, 'D', p.principal_amount], [walletCode(p.user_id), 'C', total],
        [poolCode(p.product_id), 'D', p.return_amount], [ACC.realised, 'C', p.return_amount]]);
      await c.query(`UPDATE payouts SET status='paid', paid_at=now(), released_by=$2, transaction_id=$3, failure_reason=NULL WHERE id=$1`, [id, by.type === 'admin' ? by.id : null, t.id]);
      await c.query(`UPDATE investment_schedules SET status='paid' WHERE id=$1`, [p.schedule_id]);
      await c.query(`UPDATE investments i SET paid_return=paid_return+$2, status=CASE WHEN status='matured' AND NOT EXISTS (SELECT 1 FROM payouts y WHERE y.investment_id=i.id AND y.status<>'paid') THEN 'completed' ELSE status END,
        closed_at=CASE WHEN status='matured' AND NOT EXISTS (SELECT 1 FROM payouts y WHERE y.investment_id=i.id AND y.status<>'paid') THEN now() END WHERE id=$1`, [p.investment_id, p.return_amount]);
      await notify(c, p.user_id, 'payout', { amount: fmt(total), product: p.product, ref: p.reference }, '/portfolio/' + p.investment_id);
      await audit(c, by, 'payout.released', ['payout', id], { reference: p.reference, amount: total });
      return { status: 'paid' };
    });
  } catch (e) {
    if (!(e instanceof AppError) || e.code !== 'insufficient_funds') throw e;
    await tx(async c => {
      const p = await get(c, id);
      if (p.status === 'paid') return;
      await c.query(`UPDATE payouts SET status='failed', failure_reason=$2 WHERE id=$1`, [id, e.message]);
      if (p.status !== 'failed') await notify(c, p.user_id, 'payout_failed', { product: p.product }, '/portfolio/' + p.investment_id);
      await audit(c, by, 'payout.failed', ['payout', id], { reference: p.reference, reason: e.message });
    });
    return { status: 'failed', reason: e.message };
  }
}
