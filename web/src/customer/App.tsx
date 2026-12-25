import { createContext, useContext, useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { ArrowUpRight, Bell, Compass, Home as HomeIcon, PieChart, ReceiptText, UserRound } from 'lucide-react';
import { api, setSignedOut, useApi } from '../shared/api.ts';
import { Empty, Failed, Logo, Spinner, useConfig } from '../shared/ui.tsx';
import { Auth } from './Auth.tsx';
import { Landing } from './Landing.tsx';
import { Home } from './Home.tsx';
import { Activity, ActivityDetail } from './Activity.tsx';
import { AddMoney, Receive, Send, Withdraw } from './Money.tsx';
import { InvestList, Product } from './Invest.tsx';
import { Portfolio, PortfolioDetail } from './Portfolio.tsx';
import { Finish, needsProfile } from './Finish.tsx';
import { Notifications, Profile } from './Profile.tsx';
export type Me = { user: any; unread: number; kyc: any; levels: any[]; limits: { perTx: number; daily: number } };
const MeCtx = createContext<{ me: Me; refresh: () => Promise<void>; signOut: () => void }>(null!); export const useMe = () => useContext(MeCtx);
const NAV = [['/', 'Home', HomeIcon], ['/invest', 'Invest', Compass], ['/send', 'Send', ArrowUpRight], ['/portfolio', 'Portfolio', PieChart], ['/activity', 'Activity', ReceiptText]] as const;
export function App() {
  const cfg = useConfig(), q = useApi<Me>('/me'), [out, setOut] = useState(false), loc = useLocation();
  useEffect(() => setSignedOut(() => setOut(true)), []);
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  const signedIn = async () => { await q.reload(); setOut(false); };
  if (cfg.maintenance) return <main className="center-page"><Empty title="We will be back soon">{cfg.maintenance}</Empty></main>;
  if (out || q.error?.status === 401) return loc.pathname === '/' ? <Landing /> : <Auth key={loc.pathname === '/register' ? 'r' : 'l'} start={loc.pathname === '/register' ? 'register' : 'login'} done={signedIn} />;
  if (!q.data) return <main className="center-page">{q.error ? <Failed error={q.error.message} retry={q.reload} /> : <Spinner />}</main>;
  const signOut = async () => { await api('/logout', { body: {} }).catch(() => {}); setOut(true); };
  return <MeCtx.Provider value={{ me: q.data, refresh: q.reload, signOut }}>
    <header className="top"><div><Link to="/" aria-label="Home"><Logo /></Link>
      <nav aria-label="Main">{NAV.map(([to, l, I]) => <NavLink key={to} to={to} end={to === '/'} className={to === '/send' ? 'mid' : ''}><i><I size={21} /></i>{l}</NavLink>)}</nav>
      <div className="row tight"><Link className="icon-btn" to="/notifications" aria-label={`Notifications, ${q.data.unread} unread`}><Bell size={21} />{q.data.unread > 0 && <i className="badge">{q.data.unread > 9 ? '9+' : q.data.unread}</i>}</Link><Link className="icon-btn" to="/profile" aria-label="Profile"><UserRound size={21} /></Link></div></div></header>
    <main className="page"><Routes>
      <Route path="/" element={<Home />} /><Route path="/activity" element={<Activity />} /><Route path="/activity/:id" element={<ActivityDetail />} />
      <Route path="/send" element={<Send />} /><Route path="/add" element={<AddMoney />} /><Route path="/withdraw" element={<Withdraw />} /><Route path="/receive" element={<Receive />} />
      <Route path="/invest" element={<InvestList />} /><Route path="/invest/:id" element={<Product />} /><Route path="/portfolio" element={<Portfolio />} /><Route path="/portfolio/:id" element={<PortfolioDetail />} />
      <Route path="/profile" element={<Profile />} /><Route path="/notifications" element={<Notifications />} />
      <Route path="/finish-profile" element={<Finish />} /><Route path="/login" element={<Navigate to="/" replace />} /><Route path="/register" element={<Navigate to={needsProfile(q.data.user) ? '/finish-profile' : '/'} replace />} />
      <Route path="*" element={<Empty title="Page not found" action={<Link className="btn ghost" to="/">Go home</Link>} />} />
    </Routes></main></MeCtx.Provider>;
}
