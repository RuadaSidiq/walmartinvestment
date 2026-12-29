import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { api, setSignedOut, useAction, useApi } from '../shared/api.ts';
import { Button, Empty, ErrorNote, Failed, Field, Form, Logo, Notice, Spinner, Password } from '../shared/ui.tsx';
import { day } from '../shared/format.ts';
import { Overview } from './Overview.tsx';
import { RequestPage, Requests } from './Requests.tsx';
import { Review } from './Review.tsx';
import { Customer, Customers, Kyc } from './Customers.tsx';
import { Fraud, Transaction, Transactions, Treasury } from './Money.tsx';
import { Categories, ProductEdit, Products } from './Products.tsx';
import { Investment, Investments } from './Investments.tsx';
import { Returns } from './Returns.tsx';
import { Reports } from './Reports.tsx';
import { Messages } from './Messages.tsx';
import { BankTransfers } from './BankTransfers.tsx';
import { ComposePage } from './Compose.tsx';
import { Account, Admins, Audit, LimitsPage, Outbox, Settings } from './System.tsx';
export type Admin = { id: string; name: string; email: string; role: string; roleId: string; totpEnabled: boolean; permissions: string[]; today: string; approvals: { on: boolean; treasuryThreshold: number; payoutThreshold: number }; waiting: { approvals: number; kyc: number; support: number; bank: number; info: number } };
const COUNT: Record<string, keyof Admin['waiting']> = { '/kyc': 'kyc', '/requests': 'info', '/support': 'support', '/treasury': 'approvals', '/bank-transfers': 'bank' };
const Ctx = createContext<{ me: Admin; can: (p: string) => boolean; refresh: () => Promise<void> }>(null!); export const useAdmin = () => useContext(Ctx);
const NAV: [string, [string, string, string][]][] = [
  ['', [['/', 'Overview', 'overview.view']]],
  ['Customers', [['/kyc', 'Approve people', 'kyc.review'], ['/customers', 'All customers', 'customers.view'], ['/requests', 'Request information', 'customers.sensitive'], ['/messages', 'Send a message', 'support.answer'], ['/support', 'Support messages', 'support.answer'], ['/fraud', 'Fraud flags', 'transactions.view']]],
  ['Money', [['/treasury', 'Send funds', 'treasury.view'], ['/bank-transfers', 'Bank transfers', 'transactions.view'], ['/transactions', 'Transactions', 'transactions.view'], ['/limits', 'Limits', 'settings.view']]],
  ['Investments', [['/products', 'Products', 'products.view'], ['/categories', 'Categories', 'products.view'], ['/investments', 'All investments', 'investments.view'], ['/returns', 'Returns and payouts', 'returns.view']]],
  ['Control', [['/reports', 'Reports', 'reports.view'], ['/audit', 'Audit log', 'audit.view'], ['/settings', 'Settings', 'settings.view'], ['/admins', 'Administrators', 'admins.manage'], ['/outbox', 'Message outbox', 'outbox.view']]],
];
function Login({ done }: { done: () => Promise<void> }) {
  const a = useAction(), [mfa, setMfa] = useState(false), [step, setStep] = useState<'in' | 'forgot' | 'reset'>('in'), [saved, setSaved] = useState(false), [f, set] = useState({ email: '', password: '', code: '' });
  const go = (s: typeof step) => { a.setError(null); set(x => ({ ...x, password: '', code: '' })); setStep(s); };
  const bind = (k: keyof typeof f) => ({ value: f[k], onChange: (e: any) => set({ ...f, [k]: e.target.value }) });
  const email = <Field label="Work email" error={a.error?.fields.email}><input type="email" autoComplete="username" {...bind('email')} /></Field>;
  if (step !== 'in') return <main className="a-login"><Logo /><h1>{step === 'forgot' ? 'Reset password' : 'New password'}</h1><ErrorNote e={a.error} />
    {step === 'reset' && <Notice>If {f.email.trim()} is an administrator, a code is on its way to that inbox. Check spam too.</Notice>}
    <Form onSubmit={() => a.run(async () => { if (step === 'forgot') { await api('/admin/password/forgot', { body: { email: f.email } }); return go('reset'); } await api('/admin/password/reset', { body: { email: f.email, code: f.code.trim(), password: f.password } }); setSaved(true); go('in'); })}>
      {step === 'forgot' ? email : <><Field label="6-digit code" error={a.error?.fields.code}><input inputMode="numeric" autoComplete="one-time-code" {...bind('code')} /></Field><Field label="New password" error={a.error?.fields.password} hint="At least 10 characters with a number."><Password autoComplete="new-password" {...bind('password')} /></Field></>}
      <Button type="submit" busy={a.busy}>{step === 'forgot' ? 'Email me a code' : 'Save password'}</Button></Form><p><button className="link" onClick={() => go('in')}>Back to sign in</button></p></main>;
  return <main className="a-login"><Logo /><h1>Administration</h1>{saved && !a.error && <Notice>Password saved. Sign in with it now.</Notice>}<ErrorNote e={a.error} /><Form onSubmit={() => a.run(async () => { if (mfa) { await api('/admin/login/totp', { body: { code: f.code } }); return done(); } const r = await api('/admin/login', { body: f }); if (r.mfaRequired) setMfa(true); else await done(); })}>
    {mfa ? <Field label="Authenticator code"><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus {...bind('code')} /></Field> : <>{email}<Field label="Password"><Password autoComplete="current-password" {...bind('password')} /></Field></>}<Button type="submit" busy={a.busy}>Sign in</Button></Form>{!mfa && <p><button className="link" onClick={() => go('forgot')}>Forgot password?</button></p>}<p className="mute sm">Every action you take here is recorded in the audit log.</p></main>;
}
export function App() {
  const q = useApi<Admin>('/admin/me'), [out, setOut] = useState(false), [menu, setMenu] = useState(false), loc = useLocation();
  useEffect(() => setSignedOut(() => setOut(true)), []);
  useEffect(() => { setMenu(false); window.scrollTo(0, 0); }, [loc.pathname]);
  // Keeps the counts current when moving around or coming back to the tab, without asking all the time.
  const was = useRef(loc.pathname);
  useEffect(() => { if (was.current !== loc.pathname) { was.current = loc.pathname; if (q.data && !out) q.reload(); } }, [loc.pathname]);
  useEffect(() => { const f = () => { if (document.visibilityState === 'visible' && q.data && !out) q.reload(); }; document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f); }, [!q.data, out]);
  if (out || q.error?.status === 401) return <Login done={async () => { await q.reload(); setOut(false); }} />;
  if (!q.data) return <main className="center-page">{q.error ? <Failed error={q.error.message} retry={q.reload} /> : <Spinner />}</main>;
  const me = q.data, can = (p: string) => me.permissions.includes(p);
  const G = (p: string, el: React.ReactNode) => can(p) ? el : <Empty title="No access">Your role does not include this page.</Empty>;
  return <Ctx.Provider value={{ me, can, refresh: q.reload }}><div className="a-shell">
    <aside className={menu ? 'open' : ''}><div className="a-brand"><Logo light tag="Admin" /><button className="icon-btn" aria-label={menu ? 'Close menu' : 'Open menu'} aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? <X /> : <Menu />}</button></div>
      <nav aria-label="Admin">{NAV.map(([g, items]) => { const v = items.filter(i => can(i[2])); return v.length > 0 && <div key={g}>{g && <h2>{g}</h2>}{v.map(([to, l]) => <NavLink key={to} to={to} end={to === '/'}>{l}{COUNT[to] && me.waiting[COUNT[to]] > 0 && <span className="count"><span className="sr">, </span>{me.waiting[COUNT[to]]}<span className="sr"> waiting</span></span>}</NavLink>)}</div>; })}</nav>
      <div className="a-who"><NavLink to="/account"><b>{me.name}</b><small>{me.role}</small></NavLink><button className="link" onClick={async () => { await api('/admin/logout', { body: {} }).catch(() => {}); setOut(true); }}>Sign out</button></div></aside>
    <main className="a-main"><p className="a-date">Business date {day(me.today)}</p>{me.waiting.approvals > 0 && loc.pathname !== '/treasury' && <Notice tone="warn" action={<Link className="btn small primary" to="/treasury">Review</Link>}>{me.waiting.approvals === 1 ? 'A payment is waiting for your approval.' : `${me.waiting.approvals} payments are waiting for your approval.`}</Notice>}<Routes>
      <Route path="/" element={G('overview.view', <Overview />)} /><Route path="/customers" element={G('customers.view', <Customers />)} /><Route path="/customers/:id" element={G('customers.view', <Customer />)} /><Route path="/kyc" element={G('kyc.review', <Kyc />)} /><Route path="/kyc/:id" element={G('kyc.review', G('customers.view', <Review key={loc.pathname} />))} /><Route path="/requests" element={G('customers.sensitive', <Requests />)} /><Route path="/requests/:id" element={G('customers.sensitive', <RequestPage key={loc.pathname} />)} /><Route path="/fraud" element={G('transactions.view', <Fraud />)} />
      <Route path="/treasury" element={G('treasury.view', <Treasury />)} /><Route path="/limits" element={G('settings.view', <LimitsPage />)} /><Route path="/transactions" element={G('transactions.view', <Transactions />)} /><Route path="/transactions/:id" element={G('transactions.view', <Transaction />)} />
      <Route path="/products" element={G('products.view', <Products />)} /><Route path="/products/:id" element={G('products.view', <ProductEdit key={loc.pathname} />)} /><Route path="/categories" element={G('products.view', <Categories />)} /><Route path="/investments" element={G('investments.view', <Investments />)} /><Route path="/investments/:id" element={G('investments.view', <Investment />)} /><Route path="/returns" element={G('returns.view', <Returns />)} />
      <Route path="/bank-transfers" element={G('transactions.view', <BankTransfers />)} /><Route path="/messages" element={G('support.answer', <ComposePage />)} /><Route path="/support" element={G('support.answer', <Messages />)} /><Route path="/reports" element={G('reports.view', <Reports />)} /><Route path="/audit" element={G('audit.view', <Audit />)} /><Route path="/settings" element={G('settings.view', <Settings />)} /><Route path="/admins" element={G('admins.manage', <Admins />)} /><Route path="/outbox" element={G('outbox.view', <Outbox />)} /><Route path="/account" element={<Account />} />
      <Route path="*" element={<Empty title="Page not found" />} /></Routes></main></div></Ctx.Provider>;
}
