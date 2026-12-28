import { Link } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Landmark, Plus } from 'lucide-react';
import { useApi } from '../shared/api.ts';
import { Avatar, Loaded } from '../shared/ui.tsx';
import { day, money, TX } from '../shared/format.ts';
import { BankLogo } from '../shared/BankLogo.tsx';
import { useMe, useNews } from './App.tsx';
import { InstallCard, NudgePush } from './Extras.tsx';
import { needsProfile } from './Finish.tsx';
/** One statement line: who or which way, what and when, amount. */
export const TxRow = ({ t }: { t: any }) => { const [d, m] = day(t.createdAt).split(' '), I = t.direction === 'in' ? ArrowDownLeft : ArrowUpRight; return <Link to={'/activity/' + t.id} className="tx pic">{t.person ? <Avatar name={t.title} photo={t.person.photo} size={42} /> : t.toBank ? <BankLogo name={t.institution} /> : <i className="way"><I size={20} /></i>}
  <span><b>{t.title || TX[t.type]}</b><small><time dateTime={t.createdAt}>{d} {m}</time>, {(t.person ? t.direction === 'in' ? 'received' : 'sent' : TX[t.type]).toLowerCase()}{t.status !== 'completed' && <em className={t.status}> {t.status}</em>}</small></span><b className={'num amt ' + (t.status === 'failed' ? 'struck' : t.direction)}>{t.direction === 'in' ? '+' : '-'}{money(t.amount)}</b></Link>; };
/** Only the next thing to do, never the whole list. */
function NextStep() {
  const { me: { user: u } } = useMe();
  const steps: [string, string, boolean, string][] = [['Confirm your email', 'So we can email you when money moves', u.emailVerified, '/profile#contact'], ['Finish your profile', 'Takes a minute', !needsProfile(u), '/finish-profile'], ['Create a transaction PIN', 'You enter it each time you pay', u.hasPin, '/profile#security']], next = steps.find(s => !s[2]);
  return next ? <Link className="panel next" to={next[3]}><span><b>{next[0]}</b><small>{next[1]}</small></span><ChevronRight size={20} /></Link> : <><NudgePush /><InstallCard /></>;
}
const DO = [['/send', 'Send', ArrowUpRight], ['/add', 'Add', Plus], ['/receive', 'Receive', ArrowDownLeft], ['/withdraw', 'Withdraw', Landmark]] as const;
export function Home() {
  const { me } = useMe(), o = useApi('/overview');
  useNews(o.reload);
  return <Loaded q={o}>{d => <div className="home">
    <section className="money-now"><h1>Hi {me.user.firstName}, you have</h1><strong className="num">{money(d.available)}</strong>{d.invested > 0 && <Link to="/portfolio">{money(d.invested)} invested <ChevronRight size={16} /></Link>}</section>
    <nav className="do" aria-label="Move money">{DO.map(([to, l, I]) => <Link key={to} to={to}><i><I size={22} /></i>{l}</Link>)}</nav>
    <NextStep />
    <section className="latest"><header className="between"><h2>Recent</h2>{d.recent.length > 0 && <Link className="link" to="/activity">See all</Link>}</header>{d.recent.length ? <div className="panel tx-list">{d.recent.slice(0, 5).map((t: any) => <TxRow key={t.id} t={t} />)}</div> : <p className="panel mute">Payments you send and receive will show here.</p>}</section>
  </div>}</Loaded>;
}
