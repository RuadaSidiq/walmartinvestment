import { useEffect, useState, type ReactNode } from 'react';
import { KeyRound, MailCheck } from 'lucide-react';
import { api, useAction } from '../shared/api.ts';
import { Button, ErrorNote, Field, Form, Logo, Notice, Password, useConfig, useToast } from '../shared/ui.tsx';
import { useMe } from './App.tsx';
import { Finish } from './Finish.tsx';
import { PinPad } from './Pad.tsx';
import { ConfirmContact } from './Welcome.tsx';
/** The first thing still missing. Nobody gets to their account before all three are done; the server keeps the same order. */
export const setupStep = (u: any): 'email' | 'details' | 'pin' | null => !u.emailVerified ? 'email' : u.kycStatus === 'none' ? 'details' : !u.hasPin ? 'pin' : null;
export const STEPS = 4;
export const Progress = ({ at }: { at: number }) => <div className="setup-bar" role="img" aria-label={`Step ${at} of ${STEPS}`}>{Array.from({ length: STEPS }, (_, i) => <i key={i} className={i < at ? 'on' : ''} />)}</div>;
const Top = ({ icon, title }: { icon: ReactNode; title: string }) => <div className="hello-top"><i className="hello-i">{icon}</i><h1>{title}</h1></div>;
export function Setup() {
  const { me, signOut } = useMe(), mail = useConfig().support?.email, step = setupStep(me.user);
  useEffect(() => { scrollTo(0, 0); }, [step]);
  return <><header className="top"><div><Logo /><div className="row"><button type="button" className="link" onClick={signOut}>Sign out</button></div></div></header>
    <main className="page setup"><Progress at={step === 'email' ? 1 : step === 'details' ? 2 : 3} />
      {step === 'email' ? <Email /> : step === 'details' ? me.ask && Object.values(me.ask).some(Boolean) ? <Finish setup /> : <NothingAsked /> : <Pin />}
      {mail && <p className="center mute sm">Need help? <a className="link" href={'mailto:' + mail}>{mail}</a></p>}</main></>;
}
function Email() {
  const { refresh } = useMe(), a = useAction(), toast = useToast(), [change, setChange] = useState(false), [n, setN] = useState(0), [f, set] = useState({ email: '', password: '' });
  if (change) return <div className="hello"><Top icon={<MailCheck size={34} />} title="Change your email" /><Form onSubmit={() => a.run(async () => { await api('/me/email', { body: f }); await refresh(); setN(n + 1); setChange(false); toast('Email changed'); })}>
    <Field label="Email address" error={a.error?.fields?.email}><input type="email" autoComplete="email" value={f.email} onChange={e => set({ ...f, email: e.target.value })} /></Field><Field label="Your password"><Password autoComplete="current-password" value={f.password} onChange={e => set({ ...f, password: e.target.value })} /></Field><ErrorNote e={a.error} />
    <Button type="submit" className="full" busy={a.busy} disabled={!f.email || !f.password}>Save and send a code</Button><button type="button" className="link self-center" onClick={() => setChange(false)}>Back</button></Form></div>;
  return <div className="hello"><Top icon={<MailCheck size={34} />} title="Confirm your email" /><ConfirmContact key={n} what="email" done={() => {}} /><button type="button" className="link self-center" onClick={() => { a.setError(null); setChange(true); }}>Use a different email</button></div>;
}
/** Every question is switched off in Settings, so there is nothing to show. */
function NothingAsked() {
  const { refresh } = useMe(), a = useAction(), go = () => a.run(async () => { await api('/kyc', { body: {} }); await refresh(); });
  useEffect(() => { go(); }, []);
  return a.error ? <div className="hello"><ErrorNote e={a.error} /><Button onClick={go}>Try again</Button></div> : null;
}
function Pin() {
  const { refresh } = useMe(), a = useAction(), toast = useToast(), [first, setFirst] = useState(''), [pin, setPin] = useState(''), [bad, setBad] = useState(''), [password, setPassword] = useState(''), ask = a.error?.code === 'wrong_password';
  const save = () => a.run(async () => { try { await api('/security/pin', { body: { pin: first, password } }); } catch (e: any) { if (e.code !== 'wrong_password') { setFirst(''); setPin(''); } throw e; } await refresh(); toast('PIN saved'); });
  const next = () => { setBad(''); if (!first) { a.setError(null); setFirst(pin); setPin(''); } else if (pin !== first) { setFirst(''); setPin(''); setBad('The PINs do not match. Start again.'); } else save(); };
  return <div className="hello"><Top icon={<KeyRound size={34} />} title={first ? 'Enter it once more' : 'Create your PIN'} /><p className="center">You enter this 4-digit PIN each time you send money.</p>
    <Form onSubmit={next}><Field label={first ? 'Repeat PIN' : 'New PIN'}><PinPad key={first ? 2 : 1} autoFocus value={pin} onChange={setPin} /></Field>{bad && <Notice tone="bad">{bad}</Notice>}
      {ask && <Field label="Your password"><Password autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></Field>}<ErrorNote e={a.error} />
      <Button type="submit" className="full" busy={a.busy} disabled={pin.length !== 4 || (ask && !password)}>{first ? 'Save PIN' : 'Continue'}</Button></Form></div>;
}
