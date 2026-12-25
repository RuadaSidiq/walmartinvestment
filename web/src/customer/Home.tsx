import { Link } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, Check } from 'lucide-react';
import { useApi } from '../shared/api.ts';
import { Avatar, Empty, Loaded } from '../shared/ui.tsx';
import { ChartCard, LineChart } from '../shared/charts.tsx';
import { day, money, TX } from '../shared/format.ts';
import { useMe, useNews } from './App.tsx';
import { InstallCard } from './Extras.tsx';
import { ProductRow } from './Invest.tsx';
import { InvestmentRow } from './Portfolio.tsx';
/** One statement line: who or which way, what and when, amount. */
export const TxRow = ({ t }: { t: any }) => { const [d, m] = day(t.createdAt).split(' '), I = t.direction === 'in' ? ArrowDownLeft : ArrowUpRight; return <Link to={'/activity/' + t.id} className="tx pic">{t.person ? <Avatar name={t.title} photo={t.person.photo} size={42} /> : <i className="way"><I size={20} /></i>}
  <span><b>{t.title || TX[t.type]}</b><small><time dateTime={t.createdAt}>{d} {m}</time>, {(t.person ? t.direction === 'in' ? 'received' : 'sent' : TX[t.type]).toLowerCase()}{t.status !== 'completed' && <em className={t.status}> {t.status}</em>}</small></span><b className={'num amt ' + (t.status === 'failed' ? 'struck' : t.direction)}>{t.direction === 'in' ? '+' : '-'}{money(t.amount)}</b></Link>; };
function Setup() {
  const { me: { user: u } } = useMe();
  const steps: [string, string, boolean, string][] = [['Confirm your email', 'Raises your payment limit', u.emailVerified, '/profile#contact'], ['Create a transaction PIN', 'Needed to authorise payments', u.hasPin, '/profile#security'], [u.kycStatus === 'pending' ? 'Profile in review' : 'Finish your profile', 'Needed before your first transaction', ['approved', 'pending'].includes(u.kycStatus), '/finish-profile']];
  if (steps.every(s => s[2])) return null;
  return <section className="setup"><h2>Before you start</h2><ol>{steps.map(([l, why, ok, to], i) => <li key={l} className={ok ? 'done' : ''}><i>{ok ? <Check size={15} /> : i + 1}</i>{ok ? <span>{l}</span> : <Link to={to}>{l}<small>{why}</small></Link>}</li>)}</ol></section>;
}
export function Home() {
  const { me } = useMe(), o = useApi('/overview'), p = useApi('/portfolio'), m = useApi('/products'), active = p.data?.investments.filter((i: any) => i.status === 'active') ?? [];
  useNews(() => { o.reload(); p.reload(); });
  return <Loaded q={o}>{d => <div className="home">
    <section className="money-now"><h1>Available, {me.user.firstName}</h1><strong className="num">{money(d.available)}</strong>
      <dl><div><dt>Invested</dt><dd className="num">{money(d.invested)}</dd></div><div><dt>Total</dt><dd className="num">{money(d.total)}</dd></div><div><dt>Returns paid</dt><dd className="num">{money(d.earned)}</dd></div><div><dt>Accrued, not paid</dt><dd className="num">{money(d.pending)}</dd></div></dl></section>
    <nav className="do" aria-label="Move money"><Link to="/send">Send</Link><Link to="/add">Add money</Link><Link to="/receive">Receive</Link><Link to="/withdraw">Withdraw</Link></nav>
    <InstallCard /><Setup />
    <section className="card latest"><header><h2>Latest</h2><Link className="link" to="/activity">All activity</Link></header>{d.recent.length ? <div className="tx-list">{d.recent.map((t: any) => <TxRow key={t.id} t={t} />)}</div> : <Empty title="No transactions yet">Your wallet opened at zero. Money you add, send or receive is listed here.</Empty>}</section>
    <ChartCard title="Wallet balance" sub="End of day, last 30 days" table={{ head: ['Date', 'Balance'], rows: d.history.map((h: any) => [day(h.day), money(h.value)]) }}><LineChart days={d.history.map((h: any) => h.day)} series={[{ name: 'Balance', color: 'var(--s1)', values: d.history.map((h: any) => h.value) }]} height={230} /></ChartCard>
    {active.length > 0 && <section className="card wide"><header><h2>Your investments</h2><Link className="link" to="/portfolio">Portfolio</Link></header>{active.slice(0, 3).map((i: any) => <InvestmentRow key={i.id} i={i} today={p.data.today} />)}</section>}
    {m.data?.rows.length > 0 && <section className="card wide"><header><h2>Open to investment</h2><Link className="link" to="/invest">All opportunities</Link></header>{m.data.rows.filter((x: any) => x.status === 'published').slice(0, 3).map((x: any) => <ProductRow key={x.id} p={x} />)}</section>}
  </div>}</Loaded>;
}
