import { Link } from 'react-router-dom';
import { useApi } from '../shared/api.ts';
import { Loaded, Notice } from '../shared/ui.tsx';
import { Bars, ChartCard, LineChart } from '../shared/charts.tsx';
import { day, money, nice, num, short, time } from '../shared/format.ts';
import { useAdmin } from './App.tsx';
import { Facts } from './kit.tsx';
import { AddFunds } from './Money.tsx';
export function Overview() {
  const q = useApi('/admin/overview'), { can } = useAdmin();
  return <Loaded q={q}>{d => { const tasks = [[d.tasks.kyc, 'people to approve', '/kyc', 'kyc.review'], [d.tasks.support, 'support messages to answer', '/support', 'support.answer'], [d.tasks.approvals, 'treasury requests to approve', '/treasury', 'treasury.view'], [d.tasks.investments, 'investment applications', '/investments', 'investments.view'], [d.tasks.payouts, 'payouts to work through', '/returns', 'returns.view'], [d.tasks.fraud, 'fraud flags open', '/fraud', 'transactions.view']].filter(t => t[0] && can(t[3])) as [number, string, string][];
    return <div className="ov">
      <section className="ov-lead"><div><h1>Treasury</h1><strong className="num">{money(d.treasury)}</strong><p>Available to send. {money(d.sent)} sent to customers so far.</p></div><div className="row"><AddFunds balance={d.treasury} done={q.reload} />{can('treasury.send') && <Link className="btn" to="/treasury">Send funds</Link>}</div></section>
      <section className="ov-tasks"><h2>Waiting for someone</h2>{tasks.length ? <ul>{tasks.map(([n, l, to]) => <li key={to}><Link to={to}><b className="num">{n}</b>{l}</Link></li>)}</ul> : <p className="mute">Nothing is waiting.</p>}</section>
      {!d.health.ok && <Notice tone="bad">The ledger does not balance. Stop payments and investigate: {d.health.drift} accounts differ from their entries.</Notice>}
      <section className="card span"><header><h2>What we owe customers</h2><small className="mute">Customer money is never counted as revenue</small></header><Facts items={[['Wallet balances', short(d.wallets)], ['Principal held', short(d.invested)], ['Accrued returns', money(d.accrued)], ['Payouts pending', money(d.pending)], ['Payouts completed', money(d.paid)]]} /></section>
      <section className="card span"><header><h2>Activity to date</h2></header><Facts items={[['Customers', num(d.customers), `${num(d.verified)} verified, ${d.new_week} new this week`], ['Deposits', short(d.deposits)], ['Withdrawals', short(d.withdrawals)], ['Transfers', short(d.transfers)], ['Investments', num(d.active), `active, ${d.matured} matured`], ['Fee revenue', money(d.revenue)]]} /></section>
      <div className="ov-wide"><ChartCard title="Payments completed" sub="Per day, last 14 days" table={{ head: ['Date', 'Deposits', 'Transfers', 'Withdrawals'], rows: d.flows.map((f: any) => [day(f.day), money(f.deposits), money(f.transfers), money(f.withdrawals)]) }}><LineChart height={260} days={d.flows.map((f: any) => f.day)} series={[{ name: 'Deposits', color: 'var(--s1)', values: d.flows.map((f: any) => f.deposits) }, { name: 'Transfers', color: 'var(--s2)', values: d.flows.map((f: any) => f.transfers) }, { name: 'Withdrawals', color: 'var(--s3)', values: d.flows.map((f: any) => f.withdrawals) }]} /></ChartCard></div>
      <section className="card"><header><h2>Principal by product</h2></header><Bars rows={d.products} /></section>
      <div className="ov-wide"><ChartCard title="Capital invested" sub="Cumulative, last 30 days" table={{ head: ['Date', 'Invested'], rows: d.investedTrend.map((f: any) => [day(f.day), money(f.value)]) }}><LineChart days={d.investedTrend.map((f: any) => f.day)} series={[{ name: 'Invested', color: 'var(--s1)', values: d.investedTrend.map((f: any) => f.value) }]} /></ChartCard></div>
      <ChartCard title="Customers" sub="Total, last 30 days" table={{ head: ['Date', 'Customers'], rows: d.growth.map((f: any) => [day(f.day), f.value]) }}><LineChart days={d.growth.map((f: any) => f.day)} integer fmt={num} axis={num} series={[{ name: 'Customers', color: 'var(--s1)', values: d.growth.map((f: any) => f.value) }]} /></ChartCard>
      <section className="card span"><header><h2>Recent actions</h2>{can('audit.view') && <Link className="link" to="/audit">Audit log</Link>}</header><ul className="log">{d.recent.map((l: any) => <li key={l.id}><time>{time(l.created_at)}</time><b>{l.who}</b><span>{nice(l.action)}</span></li>)}</ul></section>
      <p className="mute sm span">Ledger check: debits {money(d.health.debits)}, credits {money(d.health.credits)}. {d.health.ok ? 'Balanced.' : 'Not balanced.'}</p></div>; }}</Loaded>;
}
