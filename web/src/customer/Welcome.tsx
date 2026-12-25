import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, MailCheck, MoreVertical, Share, SquarePlus } from 'lucide-react';
import { api, useAction } from '../shared/api.ts';
import { Button, ErrorNote, Field, Form, Notice, useConfig, useToast } from '../shared/ui.tsx';
import { useMe } from './App.tsx';
import { isInstalled, pushOn, pushState, useInstall } from './pwa.ts';
/** Sends a code as soon as it opens. Used right after sign-up and from the profile. */
export function ConfirmContact({ what, done }: { what: 'email' | 'phone'; done: () => void }) {
  const { me: { user: u }, refresh } = useMe(), a = useAction(), toast = useToast(), [shown, setShown] = useState(''), [code, setCode] = useState(''), asked = useRef(false);
  const send = (again?: boolean) => a.run(async () => { const r = await api(`/verify/${what}/send`, { body: {} }); setShown(r.code ?? ''); setCode(''); if (again && !r.code) toast('A new code is on its way'); });
  useEffect(() => { if (!asked.current) { asked.current = true; send(); } }, []);
  return <Form onSubmit={() => a.run(async () => { await api(`/verify/${what}/confirm`, { body: { code } }); await refresh(); toast(what === 'email' ? 'Email confirmed' : 'Phone number confirmed'); done(); })}>
    {shown ? <Notice>We cannot send this message yet. Your code is <b>{shown}</b>.</Notice> : <p>We emailed a 6-digit code to <b className="wrap">{u.email}</b>. If it does not arrive in a minute, look in your spam folder.</p>}
    <Field label="6-digit code"><input inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} /></Field><ErrorNote e={a.error} />
    <Button type="submit" className="full" busy={a.busy} disabled={code.length !== 6}>Confirm</Button><button type="button" className="link self-center" disabled={a.busy} onClick={() => send(true)}>Send a new code</button></Form>;
}
function Step({ icon, title, children, skip, later }: { icon: ReactNode; title: string; children: ReactNode; skip: string; later: () => void }) {
  return <div className="hello"><div className="hello-top">{icon}<h1>{title}</h1></div>{children}<button type="button" className="link self-center" onClick={later}>{skip}</button></div>;
}
function GetApp({ next }: { next: () => void }) {
  const cfg = useConfig(), { state, install } = useInstall(), android = /Android/.test(navigator.userAgent), here = location.host;
  useEffect(() => { if (state === 'installed') next(); }, [state]);
  return <Step icon={<img src="/icons/icon-192.png" alt="" width={84} height={84} />} title={`Get the ${cfg.brand} app`} skip="Continue without it" later={next}>
    <p className="center">Open it from your Home Screen, and get told the moment money arrives.</p>
    {state === 'ready' ? <Button className="full" onClick={async () => { await install(); next(); }}>Install the app</Button>
      : state === 'apple' ? <><ol className="how"><li><i><Share size={20} /></i><span>Tap the <b>Share</b> button in your browser</span></li><li><i><SquarePlus size={20} /></i><span>Choose <b>Add to Home Screen</b></span></li><li><i><img src="/icons/icon-192.png" alt="" width={26} height={26} /></i><span>Open {cfg.brand} from your Home Screen and sign in</span></li></ol><Button className="full" onClick={next}>I have added it</Button></>
      : android ? <><ol className="how"><li><i><MoreVertical size={20} /></i><span>Open your browser’s menu</span></li><li><i><SquarePlus size={20} /></i><span>Choose <b>Install app</b> or <b>Add to Home screen</b></span></li></ol><Button className="full" onClick={next}>I have added it</Button></>
      : <p className="panel center">On your phone, open <b>{here}</b> and sign in. You will be able to install it there.</p>}</Step>;
}
function Alerts({ next }: { next: () => void }) {
  const a = useAction(), [on, setOn] = useState(false);
  useEffect(() => { pushState().then(s => s === 'off' ? setOn(true) : next()); }, []);
  return on ? <Step icon={<i className="hello-i"><Bell size={34} /></i>} title="Know when money moves" skip="Not now" later={next}><p className="center">Get a notification on this phone each time you send or receive money.</p><Button className="full" busy={a.busy} onClick={() => a.run(async () => { await pushOn().catch(() => {}); next(); })}>Turn on notifications</Button></Step> : null;
}
/** What a new customer sees first: the app, then their email, then notifications. Each one can wait. */
export function Welcome() {
  const { me } = useMe(), nav = useNavigate(), [n, setN] = useState(isInstalled() ? 1 : 0), next = () => { scrollTo(0, 0); setN(x => x + 1); };
  useEffect(() => { document.body.classList.add('in-flow'); return () => document.body.classList.remove('in-flow'); }, []);
  const over = n > 2; useEffect(() => { if (over) nav('/', { replace: true }); }, [over]);
  useEffect(() => { if (n === 1 && me.user.emailVerified) next(); }, [n, me.user.emailVerified]);
  return n === 0 ? <GetApp next={() => setN(1)} /> : n === 1 && !me.user.emailVerified ? <Step icon={<i className="hello-i"><MailCheck size={34} /></i>} title="Confirm your email" skip="Do this later" later={next}><ConfirmContact what="email" done={() => {}} /></Step> : n === 2 ? <Alerts next={next} /> : null;
}
