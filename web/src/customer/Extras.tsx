import { useEffect, useRef, useState } from 'react';
import { Camera, Share, SquarePlus, X } from 'lucide-react';
import { api, useAction } from '../shared/api.ts';
import { Avatar, Button, Check2, ErrorNote, Field, Form, Modal, Notice, PinInput, useConfig, useToast, Password } from '../shared/ui.tsx';
import { useMe } from './App.tsx';
import { isApple, isInstalled, pushOff, pushOn, pushState, useInstall } from './pwa.ts';
/** An ID stays whole and readable, only smaller. */
export async function shrinkPage(file: File) {
  const img = await createImageBitmap(file).catch(() => { throw new Error('That picture could not be opened. Try a JPEG or PNG.'); }), k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); img.close();
  for (const q of [.86, .7, .5, .35]) { const d = c.toDataURL('image/jpeg', q).split(',')[1]; if (d.length < 1_200_000) return d; }
  throw new Error('That picture is too detailed. Try another one.');
}
/** Crops to a square, shrinks and re-encodes on the phone, so the original picture never leaves it. */
async function shrink(file: File) {
  const img = await createImageBitmap(file).catch(() => { throw new Error('That picture could not be opened. Try a JPEG or PNG.'); }), side = Math.min(img.width, img.height), c = document.createElement('canvas'); c.width = c.height = 320;
  const g = c.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, 320, 320); g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2.4, side, side, 0, 0, 320, 320); img.close();
  for (const q of [.86, .7, .5]) { const d = c.toDataURL('image/jpeg', q).split(',')[1]; if (d.length < 90_000) return d; }
  throw new Error('That picture is too detailed. Try another one.');
}
export function PhotoEdit({ plain }: { plain?: boolean }) {
  const { me: { user: u }, refresh } = useMe(), a = useAction(), toast = useToast(), [bad, setBad] = useState(''), input = useRef<HTMLInputElement>(null);
  const choose = (f?: File) => { setBad(''); if (f) a.run(async () => { const data = await shrink(f).catch(e => { setBad(e.message); return null; }); if (data) { await api('/me/photo', { body: { data } }); await refresh(); toast('Picture saved'); } if (input.current) input.current.value = ''; }); };
  return <div className="photo"><button type="button" className="photo-btn" aria-label="Change picture" disabled={a.busy} onClick={() => input.current?.click()}><Avatar name={`${u.firstName} ${u.lastName}`} photo={u.photo} size={84} /><i><Camera size={17} /></i></button><input ref={input} type="file" accept="image/*" hidden aria-label="Profile picture" onChange={e => choose(e.target.files?.[0])} />
    <div className="photo-text">{plain ? <><b>Your picture</b><p className="mute sm">Optional. Helps people know it is you.</p></> : <><h1>{u.firstName} {u.lastName}</h1><p className="mute">Account {u.accountNumber}</p></>}<p className="row tight"><button type="button" className="link" disabled={a.busy} onClick={() => input.current?.click()}>{a.busy ? 'Saving' : u.photo ? 'Change picture' : 'Add a picture'}</button>{u.photo && !a.busy && <button type="button" className="link" onClick={() => a.run(async () => { await api('/me/photo', { method: 'DELETE' }); await refresh(); toast('Picture removed'); })}>Remove</button>}</p>{bad ? <p className="err">{bad}</p> : <ErrorNote e={a.error} />}</div></div>;
}
export function Findable() {
  const { me: { user: u }, refresh } = useMe(), a = useAction();
  return <section className="card" id="privacy"><h2>Being found</h2><Check2 checked={u.discoverable} onChange={on => a.run(async () => { await api('/me/discoverable', { body: { on } }); await refresh(); })}>Let other customers find me by name</Check2><p className="mute sm">They see your name, picture and the last four characters of your account number. With this off, only someone who has your exact email, phone or account number can pay you.</p><ErrorNote e={a.error} /></section>;
}
function usePush() { const [s, set] = useState<Awaited<ReturnType<typeof pushState>> | ''>(''), load = () => pushState().then(set); useEffect(() => { load(); }, []); return [s, load] as const; }
export function PushSetting() {
  const [s, load] = usePush(), a = useAction(), toast = useToast(), [no, setNo] = useState(''), needsApp = isApple() && !isInstalled();
  const flip = () => a.run(async () => { setNo(''); try { if (s === 'on') await pushOff(); else await pushOn(); } catch (e: any) { if (e?.status !== undefined) throw e; setNo('This browser would not turn notifications on. Try installing the app first.'); } await load(); toast(s === 'on' ? 'Phone notifications are off' : await pushState() === 'on' ? 'Phone notifications are on' : 'Notifications were not allowed'); });
  return <section className="card" id="notify"><h2>Phone notifications</h2>{s === 'unsupported' ? <p>{needsApp ? 'On an iPhone or iPad, add the app to your Home Screen first. Then turn notifications on here.' : 'This browser cannot show notifications.'}</p> : s === 'blocked' ? <p>Notifications are blocked for this site. Allow them in your browser or phone settings, then come back.</p> : <><p>{s === 'on' ? 'This device tells you when money arrives, even when the app is closed.' : 'Get told when money arrives, even when the app is closed.'}</p><div><Button kind={s === 'on' ? 'ghost' : 'primary'} busy={a.busy || !s} onClick={flip}>{s === 'on' ? 'Turn off' : 'Turn on'}</Button></div></>}{no && <Notice tone="warn">{no}</Notice>}<ErrorNote e={a.error} /></section>;
}
/** One quiet offer after a payment, only where it would work. */
export function NudgePush() { const [s, load] = usePush(), a = useAction(); return s === 'off' && Notification.permission === 'default' ? <Notice action={<Button small kind="ghost" busy={a.busy} onClick={() => a.run(async () => { await pushOn().catch(() => {}); await load(); })}>Turn on</Button>}>Want to know the moment money arrives?</Notice> : null; }
const HIDE = 'crestfield-install-hidden';
export function InstallCard({ always }: { always?: boolean }) {
  const cfg = useConfig(), { state, install } = useInstall(), [hidden, setHidden] = useState(() => { try { return !always && !!localStorage.getItem(HIDE); } catch { return false; } });
  if (state === 'installed' || hidden || (state === 'manual' && !always)) return null;
  const how = state === 'ready' ? <Button small onClick={install}>Install</Button> : null;
  const text = state === 'apple' ? <span className="steps">Tap <Share size={16} aria-label="Share" /> in Safari, then <SquarePlus size={16} aria-hidden /> Add to Home Screen.</span> : state === 'ready' ? 'Opens full screen from your Home Screen, with no app store.' : 'Open this page in Chrome or Safari on your phone, then choose Add to Home Screen or Install app in the browser menu.';
  if (always) return <section className="card" id="install"><h2>Install the app</h2><p>{text}</p>{how && <div>{how}</div>}</section>;
  return <aside className="install"><img src="/icons/icon-192.png" alt="" width={44} height={44} /><div><b>Install {cfg.brand}</b><small>{text}</small></div>{how}<button type="button" className="icon-btn" aria-label="Hide" onClick={() => { try { localStorage.setItem(HIDE, '1'); } catch { /* private mode */ } setHidden(true); }}><X size={18} /></button></aside>;
}
export function PinModal({ close }: { close: () => void }) {
  const { me: { user: u }, refresh } = useMe(), a = useAction(), toast = useToast(), [f, set] = useState({ pin: '', pin2: '', password: '' });
  return <Modal title={u.hasPin ? 'Change PIN' : 'Create PIN'} onClose={close}><Form onSubmit={() => a.run(async () => { await api('/security/pin', { body: { pin: f.pin, password: f.password } }); await refresh(); toast('PIN saved'); close(); })}><Field label="New 4-digit PIN" error={a.error?.fields.pin}><PinInput value={f.pin} onChange={pin => set({ ...f, pin })} /></Field><Field label="Repeat PIN" error={f.pin2.length === 4 && f.pin2 !== f.pin ? 'The PINs do not match' : undefined}><PinInput value={f.pin2} onChange={pin2 => set({ ...f, pin2 })} /></Field><Field label="Your password"><Password autoComplete="current-password" value={f.password} onChange={e => set({ ...f, password: e.target.value })} /></Field><ErrorNote e={a.error} /><Button type="submit" busy={a.busy} disabled={f.pin.length !== 4 || f.pin !== f.pin2 || !f.password}>Save PIN</Button></Form></Modal>;
}
