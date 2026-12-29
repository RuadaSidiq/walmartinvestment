import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ArrowUpRight, Bell, Compass, Headset, Home as HomeIcon, PieChart, ReceiptText } from 'lucide-react';
import { api, setSignedOut, useApi } from '../shared/api.ts';
import { Avatar, Empty, Failed, Logo, Spinner, useConfig } from '../shared/ui.tsx';
import { Auth } from './Auth.tsx';
import { Landing } from './Landing.tsx';
import { Home } from './Home.tsx';
import { Activity, ActivityDetail } from './Activity.tsx';
import { AddMoney, Receive, Withdraw } from './Money.tsx';
import { Send } from './Send.tsx';
import { isInstalled, pushOff, pushResume } from './pwa.ts';
import { installDue, InstallPopup } from './Install.tsx';
import { InvestList, Product } from './Invest.tsx';
import { Portfolio, PortfolioDetail } from './Portfolio.tsx';
import { Finish } from './Finish.tsx';
import { Profile } from './Profile.tsx';
import { Setup, setupStep } from './Setup.tsx';
import { Welcome } from './Welcome.tsx';
import { Support } from './Support.tsx';
import { InfoRequest } from './Requests.tsx';
import { Banner, Notifications, Popup } from './Notices.tsx';
export type Me = { ask: { phone: boolean; address: boolean; dateOfBirth: boolean; ssn: boolean; idDocument: boolean }; requests: { id: string; title: string }[]; popup?: { id: string; title: string; body: string; link: string | null } | null; user: any; unread: number; kyc: any; levels: any[]; limits: { perTx: number; daily: number; sendsPerDay: number; withdrawTx: number; withdrawDaily: number; maxBalance: number } };
const MeCtx = createContext<{ me: Me; refresh: () => Promise<void>; signOut: () => void; news: number }>(null!); export const useMe = () => useContext(MeCtx);
/** Reloads a screen when something new happened to the account. */
export function useNews(reload: () => void) { const { news } = useMe(), first = useRef(news); useEffect(() => { if (news !== first.current) reload(); }, [news]); }
const NAV = [['/', 'Home', HomeIcon], ['/invest', 'Invest', Compass], ['/send', 'Send', ArrowUpRight], ['/portfolio', 'Portfolio', PieChart], ['/activity', 'Activity', ReceiptText]] as const;
export function App() {
  const cfg = useConfig(), q = useApi<Me>('/me'), [out, setOut] = useState(false), loc = useLocation(), nav = useNavigate(), [news, setNews] = useState(0), [pop, setPop] = useState<any>(null), [fresh, setFresh] = useState(false), seen = useRef<number | null>(null), me = out ? null : q.data?.user.id, unread = q.data?.unread;
  useEffect(() => setSignedOut(() => setOut(true)), []);
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  // Checks for news when the app comes back into view, when the phone gets a push, and every 20 seconds while someone is using it.
  useEffect(() => {
    if (!me) return;
    let used = Date.now(), last = used; const touch = () => { used = Date.now(); }, look = () => { last = Date.now(); q.reload(); };
    const back = () => { if (document.visibilityState === 'visible' && Date.now() - last > 3000) { touch(); look(); setNews(n => n + 1); } };
    const msg = (e: MessageEvent) => { if (e.data?.type === 'news') look(); if (e.data?.type === 'open') nav(e.data.link); };
    const t = setInterval(() => { if (document.visibilityState === 'visible' && Date.now() - used < 180_000) look(); }, 20_000);
    addEventListener('pointerdown', touch); addEventListener('keydown', touch); document.addEventListener('visibilitychange', back); navigator.serviceWorker?.addEventListener('message', msg); pushResume();
    return () => { clearInterval(t); removeEventListener('pointerdown', touch); removeEventListener('keydown', touch); document.removeEventListener('visibilitychange', back); navigator.serviceWorker?.removeEventListener('message', msg); };
  }, [me]);
  useEffect(() => { seen.current = null; }, [me]);
  useEffect(() => {
    if (unread === undefined) return; const was = seen.current; seen.current = unread; if (was === null || unread <= was) return;
    setNews(n => n + 1); api('/notifications').then(d => { const n = d.rows[0]; if (n && !n.read_at && /^(transfer_received|transfer_failed|deposit_failed|funds_|payout|support_reply|account_changed|kyc_|investment_rejected)/.test(n.kind)) setPop(n); }).catch(() => {});
  }, [unread, me]);
  // Whoever has just finished the required steps goes on to the ones that can be skipped.
  const todo = q.data && !out ? setupStep(q.data.user) : undefined, wasTodo = useRef(false);
  useEffect(() => { if (todo) wasTodo.current = true; else if (todo === null && wasTodo.current) { wasTodo.current = false; nav('/welcome', { replace: true }); } }, [todo]);
  const signedIn = async () => { await q.reload(); setOut(false); setFresh(true); };
  if (cfg.maintenance) return <main className="center-page"><Empty title="We will be back soon">{cfg.maintenance}</Empty></main>;
  if (out || q.error?.status === 401) return loc.pathname === '/' ? <Landing /> : <Auth key={loc.pathname === '/register' ? 'r' : 'l'} start={loc.pathname === '/register' ? 'register' : 'login'} done={signedIn} />;
  if (!q.data) return <main className="center-page">{q.error ? <Failed error={q.error.message} retry={q.reload} /> : <Spinner />}</main>;
  const signOut = async () => { await pushOff(false).catch(() => {}); await api('/logout', { body: {} }).catch(() => {}); setOut(true); };
  if (todo) return <MeCtx.Provider value={{ me: q.data, refresh: q.reload, signOut, news }}><Setup /></MeCtx.Provider>;
  return <MeCtx.Provider value={{ me: q.data, refresh: q.reload, signOut, news }}>
    <header className="top"><div><Link to="/" aria-label="Home"><Logo /></Link>
      <nav aria-label="Main">{NAV.map(([to, l, I]) => <NavLink key={to} to={to} end={to === '/'} className={to === '/send' ? 'mid' : ''}><i><I size={21} /></i>{l}</NavLink>)}</nav>
      <div className="row tight"><Link className="icon-btn" to="/support" aria-label="Support"><Headset size={21} /></Link><Link className="icon-btn" to="/notifications" aria-label={`Notifications, ${q.data.unread} unread`}><Bell size={21} />{q.data.unread > 0 && <i className="badge">{q.data.unread > 9 ? '9+' : q.data.unread}</i>}</Link><Link className="icon-btn" to="/profile" aria-label="Profile"><Avatar name={`${q.data.user.firstName} ${q.data.user.lastName}`} photo={q.data.user.photo} size={30} /></Link></div></div></header>
    {pop && <Banner key={pop.id} n={pop} close={() => setPop(null)} />}
    {q.data.popup ? <Popup key={q.data.popup.id} n={q.data.popup} /> : fresh && !['/welcome', '/register'].includes(loc.pathname) && !isInstalled() && installDue() && <InstallPopup close={() => setFresh(false)} />}
    <main className="page"><Routes>
      <Route path="/" element={<Home />} /><Route path="/activity" element={<Activity />} /><Route path="/activity/:id" element={<ActivityDetail />} />
      <Route path="/send" element={<Send />} /><Route path="/add" element={<AddMoney />} /><Route path="/withdraw" element={<Withdraw />} /><Route path="/receive" element={<Receive />} />
      <Route path="/invest" element={<InvestList />} /><Route path="/invest/:id" element={<Product />} /><Route path="/portfolio" element={<Portfolio />} /><Route path="/portfolio/:id" element={<PortfolioDetail />} />
      <Route path="/profile" element={<Profile />} /><Route path="/notifications" element={<Notifications />} />
      <Route path="/requests/:id" element={<InfoRequest key={loc.pathname} />} /><Route path="/welcome" element={<Welcome />} /><Route path="/support" element={<Support />} /><Route path="/finish-profile" element={<Finish />} /><Route path="/login" element={<Navigate to="/" replace />} /><Route path="/register" element={<Navigate to="/welcome" replace />} />
      <Route path="*" element={<Empty title="Page not found" action={<Link className="btn ghost" to="/">Go home</Link>} />} />
    </Routes></main></MeCtx.Provider>;
}
