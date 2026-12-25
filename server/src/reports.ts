import { many, one, pool } from './db.ts';
import type { Col } from './pdf.ts';
type Def = { title: string; note: string; cols: Col[]; sql: string; total?: string; dated: boolean };
const cust = `p.first_name||' '||p.last_name`;
const txReport = (title: string, note: string, cond: string): Def => ({ title, note, dated: true, total: 'amount', cols: [['created_at', 'Date', 'date'], ['reference', 'Reference'], ['customer', 'Customer'], ['type', 'Type'], ['amount', 'Amount', 'money'], ['fee', 'Fee', 'money'], ['status', 'Status']],
  sql: `SELECT t.created_at, t.reference, ${cust} customer, replace(t.type,'_',' ') "type", t.amount, t.fee, t.status FROM transactions t LEFT JOIN customer_profiles p ON p.user_id=t.user_id WHERE ${cond} AND t.created_at>=$1::date AND t.created_at<$2::date+1 ORDER BY t.created_at DESC` });
export const REPORTS: Record<string, Def> = {
  position: { title: 'Financial position', note: 'Every ledger account group as it stands now. Customer funds are liabilities, not revenue.', dated: false, cols: [['class', 'Class'], ['account', 'Account'], ['balance', 'Balance', 'money']],
    sql: `SELECT initcap(type) "class", CASE WHEN code LIKE 'wallet:%' THEN 'Customer wallets' WHEN code LIKE 'pool:%' THEN 'Returns funding pools' ELSE name END account, sum(balance) balance FROM ledger_accounts GROUP BY 1,2 ORDER BY 1,2` },
  balances: { title: 'Customer balances', note: 'What the platform owes each customer.', dated: false, total: 'wallet', cols: [['customer', 'Customer'], ['account_number', 'Account'], ['wallet', 'Wallet', 'money'], ['invested', 'Principal invested', 'money'], ['accrued', 'Accrued returns', 'money']],
    sql: `SELECT ${cust} customer, p.account_number, a.balance wallet, coalesce(i.invested,0) invested, coalesce(i.accrued,0) accrued FROM customer_profiles p JOIN wallets w ON w.user_id=p.user_id JOIN ledger_accounts a ON a.id=w.ledger_account_id
      LEFT JOIN (SELECT user_id, sum(principal) invested, sum(accrued_return-paid_return) accrued FROM investments WHERE status IN ('active','matured','pending_approval') GROUP BY 1) i ON i.user_id=p.user_id ORDER BY a.balance DESC` },
  deposits: txReport('Deposits', 'Sandbox deposits made by customers.', `t.type='deposit'`),
  withdrawals: txReport('Withdrawals', 'Sandbox withdrawals made by customers.', `t.type='withdrawal'`),
  transfers: txReport('Transfers', 'Internal, mobile money and bank transfers.', `t.type LIKE 'transfer%'`),
  treasury: txReport('Treasury movements', 'Demo funds added, sent or removed by administrators.', `t.type IN ('treasury_credit','treasury_debit','pool_funding','opening','treasury_topup')`),
  investments: { title: 'Investments', note: 'Principal by contract. Projected returns are not guaranteed.', dated: true, total: 'principal', cols: [['created_at', 'Date', 'date'], ['reference', 'Reference'], ['customer', 'Customer'], ['product', 'Product'], ['principal', 'Principal', 'money'], ['projected_return', 'Projected return', 'money'], ['status', 'Status']],
    sql: `SELECT i.created_at, i.reference, ${cust} customer, v.name product, i.principal, i.projected_return, replace(i.status,'_',' ') status FROM investments i JOIN customer_profiles p ON p.user_id=i.user_id JOIN investment_product_versions v ON v.id=i.version_id WHERE i.created_at>=$1::date AND i.created_at<$2::date+1 ORDER BY i.created_at DESC` },
  returns: { title: 'Investment returns', note: 'Projected, accrued (owed) and realised (paid) returns kept apart.', dated: true, total: 'accrued', cols: [['reference', 'Reference'], ['customer', 'Customer'], ['product', 'Product'], ['projected', 'Projected', 'money'], ['accrued', 'Accrued', 'money'], ['paid', 'Realised', 'money'], ['status', 'Status']],
    sql: `SELECT i.reference, ${cust} customer, v.name product, i.projected_return projected, i.accrued_return accrued, i.paid_return paid, replace(i.status,'_',' ') status FROM investments i JOIN customer_profiles p ON p.user_id=i.user_id JOIN investment_product_versions v ON v.id=i.version_id WHERE i.status NOT IN ('rejected','pending_approval') AND i.created_at>=$1::date AND i.created_at<$2::date+1 ORDER BY i.created_at DESC` },
  payouts: { title: 'Payouts', note: 'Filtered by due date.', dated: true, total: 'total', cols: [['due_date', 'Due'], ['reference', 'Reference'], ['customer', 'Customer'], ['return_amount', 'Return', 'money'], ['principal_amount', 'Principal', 'money'], ['total', 'Total', 'money'], ['status', 'Status'], ['reconciled', 'Reconciled']],
    sql: `SELECT y.due_date, y.reference, ${cust} customer, y.return_amount, y.principal_amount, y.return_amount+y.principal_amount total, replace(y.status,'_',' ') status, CASE WHEN y.reconciled_at IS NULL THEN 'No' ELSE 'Yes' END reconciled FROM payouts y JOIN customer_profiles p ON p.user_id=y.user_id WHERE y.due_date>=$1::date AND y.due_date<=$2::date ORDER BY y.due_date DESC` },
  revenue: { title: 'Platform revenue', note: 'Fees only. Customer deposits and principal are never counted here.', dated: true, total: 'revenue', cols: [['day', 'Date', 'date'], ['source', 'Source'], ['revenue', 'Revenue', 'money']],
    sql: `SELECT date_trunc('day',j.created_at) "day", a.name source, sum(CASE WHEN e.side='C' THEN e.amount ELSE -e.amount END) revenue FROM ledger_entries e JOIN ledger_accounts a ON a.id=e.account_id JOIN ledger_journals j ON j.id=e.journal_id WHERE a.type='revenue' AND j.created_at>=$1::date AND j.created_at<$2::date+1 GROUP BY 1,2 ORDER BY 1 DESC` },
  reconciliation: { title: 'Transaction reconciliation', note: 'External payments compared with provider callbacks.', dated: true, total: 'amount', cols: [['created_at', 'Date', 'date'], ['reference', 'Reference'], ['provider_ref', 'Provider ref'], ['amount', 'Our amount', 'money'], ['provider_amount', 'Provider amount', 'money'], ['status', 'Status'], ['result', 'Result']],
    sql: `SELECT t.created_at, t.reference, t.provider_ref, t.amount, (e.payload->>'amount')::bigint provider_amount, t.status, CASE WHEN e.id IS NULL THEN 'No provider record' WHEN (e.payload->>'amount')::bigint<>t.amount THEN 'Amount mismatch' WHEN t.reconciled_at IS NOT NULL THEN 'Reconciled' ELSE 'Matched, not signed off' END result
      FROM transactions t LEFT JOIN payment_events e ON e.payload->>'providerRef'=t.provider_ref WHERE t.provider IS NOT NULL AND t.created_at>=$1::date AND t.created_at<$2::date+1 ORDER BY t.created_at DESC` },
};
export async function runReport(id: string, from: string, to: string) {
  const d = REPORTS[id], rows = await many(pool, d.sql, d.dated ? [from, to] : []);
  return { id, title: d.title, note: d.note, dated: d.dated, cols: d.cols, rows, total: d.total ? { label: d.cols.find(c => c[0] === d.total)![1], value: rows.reduce((s, r) => s + Number(r[d.total!]), 0) } : null };
}
/** Independent proof that the books hold together. */
export async function ledgerHealth() {
  const s = await one(pool, `SELECT coalesce(sum(amount) FILTER (WHERE side='D'),0) debits, coalesce(sum(amount) FILTER (WHERE side='C'),0) credits FROM ledger_entries`);
  const drift = (await one(pool, `SELECT count(*) n FROM ledger_accounts a WHERE balance <> (SELECT coalesce(sum(CASE WHEN e.side=a.normal_side THEN e.amount ELSE -e.amount END),0) FROM ledger_entries e WHERE e.account_id=a.id)`)).n;
  return { ...s, drift, ok: s.debits === s.credits && drift === 0 };
}
