import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { browserSupportsWebAuthn, startRegistration } from '@simplewebauthn/browser';
import { Check, Fingerprint, LogOut, Trash2 } from 'lucide-react';
import { api, useAction, useApi } from '../shared/api.ts';
import { TotpModal } from '../shared/TotpModal.tsx';
import { Button, Empty, ErrorNote, Field, Form, Loaded, Modal, Notice, Rows, Status, Tabs, useConfig, useToast, Password } from '../shared/ui.tsx';
import { day, money, nice, time } from '../shared/format.ts';
import { useMe, useNews } from './App.tsx';
import { Findable, InstallCard, PhotoEdit, PinModal, PushSetting } from './Extras.tsx';
import { needsProfile } from './Finish.tsx';
const OFF: Record<string, string> = { send: 'sending money', receive: 'receiving money', withdraw: 'withdrawals', deposit: 'adding money', invest: 'investing' };
/** Support details that are really set; the placeholders of a new install are left out. */
export const support = (s: any): [string, string][] => { const rows = ([['Email', s.email], ['Phone', s.phone], ['Hours', s.hours], ['Address', s.address]] as [string, string][]).filter(([, v]) => v && !/\.example$|^[+0 ]+$|^Demo /.test(v)); return rows.some(([k]) => k === 'Email' || k === 'Phone') ? rows : []; }; // hours alone help nobody
const TABS = [['account', 'Account'], ['security', 'Security'], ['limits', 'Limits'], ['app', 'App']] as const, HOME: Record<string, string> = { security: 'security', limits: 'limits', notify: 'app', privacy: 'app', install: 'app' };
export function Profile() {
  const { me, signOut } = useMe(), cfg = useConfig(), { hash } = useLocation(), [tab, setTab] = useState(HOME[hash.slice(1)] ?? 'account'), help = support(cfg.support);
  useEffect(() => { if (hash) { setTab(HOME[hash.slice(1)] ?? 'account'); setTimeout(() => document.getElementById(hash.slice(1))?.scrollIntoView(), 50); } }, [hash]);
  return <div className="stack slim profile"><PhotoEdit />
    <Tabs value={tab} onChange={setTab} options={TABS.map(([a, b]) => [a, b] as [string, string])} />
    {tab === 'account' && <><Identity /><Contact /><Details />{help.length > 0 && <section className="card"><h2>Help</h2><Rows items={help} /></section>}<Button kind="ghost" onClick={signOut}><LogOut size={17} />Sign out</Button></>}
    {tab === 'security' && <Security />}
    {tab === 'limits' && <section className="card" id="limits"><h2>Your limits</h2><Rows items={[['One payment', money(me.limits.perTx)], ['Sent in 24 hours', money(me.limits.daily)], ['Times you can send in 24 hours', String(me.limits.sendsPerDay)], ['One withdrawal', money(me.limits.withdrawTx)], ['Withdrawn in 24 hours', money(me.limits.withdrawDaily)], ['Most your account can hold', me.limits.maxBalance ? money(me.limits.maxBalance) : 'No maximum']]} />
      {me.user.restrictions.length > 0 && <Notice tone="warn">Turned off by our team: {me.user.restrictions.map((x: string) => OFF[x]).join(', ')}. Contact support to ask why.</Notice>}</section>}
    {tab === 'app' && <><PushSetting /><Findable /><InstallCard always /></>}</div>;
}
function Contact() {
  const { me: { user: u }, refresh } = useMe(), [what, setWhat] = useState<'email' | 'phone' | null>(null), [demo, setDemo] = useState(''), [code, setCode] = useState(''), a = useAction(), toast = useToast();
  const send = (w: 'email' | 'phone') => a.run(async () => { const r = await api(`/verify/${w}/send`, { body: {} }); setDemo(r.demoCode ?? ''); setCode(''); setWhat(w); });
  return <section className="card" id="contact"><h2>Contact details</h2><Rows items={(['email', 'phone'] as const).map(w => [nice(w), <span className="row end">{u[w] ?? 'Not added'}{!u[w] ? null : u[w + 'Verified'] ? <Status s="approved" label="Verified" /> : <Button small kind="ghost" busy={a.busy} onClick={() => send(w)}>Verify</Button>}</span>])} />{!what && <ErrorNote e={a.error} />}
    {what && <Modal title={`Verify your ${what}`} onClose={() => setWhat(null)}><Form onSubmit={() => a.run(async () => { await api(`/verify/${what}/confirm`, { body: { code } }); await refresh(); setWhat(null); toast(nice(what) + ' verified'); })}>{demo ? <Notice>We cannot send messages here yet. Your code is <b>{demo}</b>.</Notice> : <p>We emailed a code to <b>{u.email}</b>. It lasts 15 minutes. If it does not arrive, check spam, then close this and press Verify again.</p>}<Field label="6-digit code"><input inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} /></Field><ErrorNote e={a.error} /><Button type="submit" busy={a.busy} disabled={code.length !== 6}>Confirm</Button></Form></Modal>}</section>;
}
function Details() {
  const { me: { user: u }, refresh } = useMe(), a = useAction(), toast = useToast(), [f, set] = useState({ fullName: `${u.firstName} ${u.lastName}`, phone: u.phone ?? '' }), e = a.error?.fields ?? {}, locked = !needsProfile(u);
  return <section className="card" id="details"><h2>Personal details</h2><Form className="mt" onSubmit={() => a.run(async () => { await api('/me', { method: 'PATCH', body: { fullName: f.fullName, phone: f.phone || null } }); await refresh(); toast('Details saved'); })}>
    <div className="two"><Field label="Full name" error={e.fullName} hint={locked ? 'Locked once your profile is submitted' : undefined}><input disabled={locked} value={f.fullName} onChange={x => set({ ...f, fullName: x.target.value })} /></Field><Field label="Phone number" error={e.phone}><input type="tel" autoComplete="tel" value={f.phone} onChange={x => set({ ...f, phone: x.target.value })} /></Field></div><ErrorNote e={a.error} /><div><Button type="submit" busy={a.busy}>Save details</Button></div></Form></section>;
}
function Identity() {
  const { me } = useMe(), u = me.user, s = u.kycStatus;
  return <section className="card stack" id="identity"><div className="between"><h2>Your profile</h2></div>{needsProfile(u) ? <>{s === 'rejected' && <Notice tone="bad">Please change this: {me.kyc?.reason}</Notice>}<p>Add your country, address and date of birth before your first transaction.</p><div><Link className="btn primary" to="/finish-profile?next=/profile">Finish profile</Link></div></>
    : <><Rows items={[['Country', u.country], ['Address', u.address], ['Date of birth', u.dateOfBirth && day(u.dateOfBirth)]].map(([k, v]) => [k, v || 'Not given'] as [string, string])} /></>}</section>;
}
function Security() {
  const { me: { user: u }, refresh } = useMe(), q = useApi('/security/sessions'), toast = useToast(), a = useAction(), [m, setM] = useState<'pin' | 'password' | 'totp' | null>(null), [f, set] = useState({ pin: '', pin2: '', password: '', current: '', code: '' }), [totp, setTotp] = useState<any>(null);
  const open = (x: 'pin' | 'password') => { a.setError(null); set({ pin: '', pin2: '', password: '', current: '', code: '' }); setM(x); }, bind = (k: keyof typeof f) => ({ value: f[k], onChange: (e: any) => set({ ...f, [k]: e.target.value }) });
  const finish = async (t: string) => { await refresh(); q.reload(); setM(null); toast(t); };
  const startTotp = () => a.run(async () => { setTotp(u.totpEnabled ? null : await api('/security/totp/setup', { body: {} })); set({ ...f, code: '' }); setM('totp'); });
  const addKey = () => a.run(async () => { const { options, challengeId } = await api('/security/passkeys/options', { body: {} }); const response = await startRegistration({ optionsJSON: options }).catch(() => null); if (response) { await api('/security/passkeys', { body: { challengeId, response, name: navigator.platform || 'This device' } }); await finish('Biometric sign-in added'); } });
  return <section className="card stack" id="security"><h2>Security</h2>
    <Rows items={[['Transaction PIN', <Button small kind="ghost" onClick={() => open('pin')}>{u.hasPin ? 'Change PIN' : 'Create PIN'}</Button>], ['Password', <Button small kind="ghost" onClick={() => open('password')}>Change password</Button>], ['Two-factor sign-in', <Button small kind="ghost" busy={a.busy} onClick={startTotp}>{u.totpEnabled ? 'Turn off' : 'Turn on'}</Button>], ...(browserSupportsWebAuthn() ? [['Fingerprint or face', <Button small kind="ghost" busy={a.busy} onClick={addKey}><Fingerprint size={16} />Add this device</Button>] as [string, any]] : [])]} />{!m && <ErrorNote e={a.error} />}
    <Loaded q={q}>{d => <>{d.passkeys.map((k: any) => <div className="between" key={k.id}><span>{k.name}<small className="mute"> added {time(k.created_at)}</small></span><button className="icon-btn" aria-label={'Remove ' + k.name} onClick={async () => { await api('/security/passkeys/' + encodeURIComponent(k.id), { method: 'DELETE' }); q.reload(); toast('Device removed'); }}><Trash2 size={17} /></button></div>)}
      <h3>Signed-in devices</h3><ul className="sessions">{d.sessions.map((s: any) => <li key={s.id}><span>{s.userAgent.match(/(Firefox|Edg|Chrome|Safari)/)?.[0].replace('Edg', 'Edge') ?? 'Browser'}{s.current && <b> (this device)</b>}</span><small className="mute">Last used {time(s.lastSeen)}</small></li>)}</ul>{d.sessions.length > 1 && <div><Button small kind="ghost" onClick={async () => { await api('/security/sessions', { method: 'DELETE' }); q.reload(); toast('Other devices signed out'); }}>Sign out other devices</Button></div>}</>}</Loaded>
    {m === 'pin' && <PinModal close={() => setM(null)} />}
    {m === 'password' && <Modal title="Change password" onClose={() => setM(null)}><Form onSubmit={() => a.run(async () => { await api('/security/password', { body: { current: f.current, password: f.password } }); await finish('Password changed'); })}><Field label="Current password"><Password autoComplete="current-password" {...bind('current')} /></Field><Field label="New password" hint="At least 10 characters with a number" error={a.error?.fields.password}><Password autoComplete="new-password" {...bind('password')} /></Field><ErrorNote e={a.error} /><Button type="submit" busy={a.busy} disabled={!f.current || !f.password}>Change password</Button></Form></Modal>}
    {m === 'totp' && <TotpModal secret={totp?.secret} base="" close={() => setM(null)} done={() => finish(u.totpEnabled ? 'Two-factor sign-in is off' : 'Two-factor sign-in is on')} />}</section>;
}
export function Notifications() {
  const q = useApi('/notifications'), { refresh, me } = useMe(); useNews(q.reload);
  return <div className="stack narrow"><div className="between"><h1>Notifications</h1>{me.unread > 0 && <Button small kind="ghost" onClick={async () => { await api('/notifications/read', { body: {} }); await Promise.all([refresh(), q.reload()]); }}><Check size={16} />Mark all read</Button>}</div>
    <section className="card"><Loaded q={q}>{d => d.rows.length ? <ul className="notes">{d.rows.map((n: any) => <li key={n.id} className={n.read_at ? '' : 'new'}>{n.link ? <Link to={n.link}><b>{n.title}</b></Link> : <b>{n.title}</b>}<p>{n.body}</p><small className="mute">{time(n.created_at)}</small></li>)}</ul> : <Empty title="No notifications" />}</Loaded></section></div>;
}
