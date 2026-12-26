import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, useAction } from '../shared/api.ts';
import { Cake, Camera, Check, IdCard, MapPin, Phone, X } from 'lucide-react';
import { Button, ErrorNote, Field, Form, Notice, useToast } from '../shared/ui.tsx';
import { useMe } from './App.tsx';
import { PhotoEdit, shrinkPage } from './Extras.tsx';
import { tel } from '../shared/format.ts';
const SKIP = new Set(['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ']);
const COUNTRIES = (() => { const d = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' }), s = new Set<string>(); for (let i = 0; i < 676; i++) { const c = String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26), n = !SKIP.has(c) && d.of(c); if (n) s.add(n); } return [...s].sort((a, b) => a.localeCompare(b)); })();
export const needsProfile = (u: any) => !['pending', 'approved'].includes(u.kycStatus);
export const notReady = (u: any) => u.kycStatus !== 'approved';
/** Shown in place of any form that would move money. The server refuses as well. This is the only place approval is mentioned. */
export function NeedProfile({ next }: { next: string }) {
  if (!needsProfile(useMe().me.user)) return <Notice>Your account is waiting for approval. We will tell you as soon as you can start.</Notice>;
  return <Notice tone="warn" action={<Link className="btn small ghost" to={'/finish-profile?next=' + encodeURIComponent(next)}>Finish profile</Link>}>Finish your profile before your first transaction. It takes a minute.</Notice>;
}
type Details = { phone: string; country: string; address: string; dateOfBirth: string; ssn: string; idType: string; idFront: string; idBack: string };
/** One card on the page. The icon turns into a tick when the card is filled in. */
const Part = ({ icon: I, title, note, done, children }: { icon: typeof Phone; title: string; note?: string; done: boolean; children: ReactNode }) => <section className={'part' + (done ? ' done' : '')}>
  <header><i>{done ? <Check size={18} /> : <I size={18} />}</i><div><h2>{title}</h2>{note && <p>{note}</p>}</div></header>{children}</section>;
function IdPhoto({ side, value, error, onChange }: { side: string; value: string; error?: string; onChange: (v: string) => void }) {
  const a = useAction();
  return <div className="id-photo"><label className={value ? 'has' : ''}>{value ? <img src={'data:image/jpeg;base64,' + value} alt={'Your ID, ' + side} /> : <Camera size={24} />}<span>{a.busy ? 'Adding' : value ? <><Check size={16} />{side} added</> : side + ' of your ID'}</span><small>{value ? 'Tap to change' : 'Take or choose a photo'}</small><input type="file" accept="image/*" aria-label={side + ' of your ID'} onChange={e => { const f = e.target.files?.[0]; if (f) a.run(async () => onChange(await shrinkPage(f))); }} /></label>{(error || a.error) && <small className="err" role="alert">{a.error?.message ?? error}</small>}</div>;
}
/** Asks only for what administrators have switched on. */
export function Finish() {
  const { me, refresh } = useMe(), u = me.user, ask = me.ask, a = useAction(), toast = useToast(), nav = useNavigate(), [sp] = useSearchParams(), [tried, setTried] = useState(false), page = useRef<HTMLDivElement>(null);
  // Like sending money: the menu steps aside until this is finished or skipped.
  useEffect(() => { document.body.classList.add('in-flow'); return () => document.body.classList.remove('in-flow'); }, []);
  const want = sp.get('next') ?? '/', next = /^\/(?![/\\])/.test(want) ? want : '/';
  const [f, set] = useState<Details>({ phone: tel(u.phone), country: u.country ?? 'United States', address: u.address ?? '', dateOfBirth: u.dateOfBirth ?? '', ssn: '', idType: 'Driver’s license', idFront: '', idBack: '' });
  const bind = (k: keyof Details) => ({ value: f[k], onChange: (e: any) => set({ ...f, [k]: e.target.value }) }), s = a.error?.fields ?? {}, back = f.idType !== 'Passport';
  if (!needsProfile(u)) return <div className="stack slim"><h1>Your profile is finished</h1><p>Thank you. We have everything we need.</p><div><Link className="btn primary" to="/">Go home</Link></div></div>;
  const miss: Partial<Record<keyof Details, string | false>> = { phone: ask.phone && f.phone.replace(/\D/g, '').length < 9 && 'Enter your phone number', country: ask.address && !f.country && 'Choose your country', address: ask.address && f.address.trim().length < 5 && 'Enter your address', dateOfBirth: ask.dateOfBirth && !f.dateOfBirth && 'Enter your date of birth',
    ssn: ask.ssn && f.ssn.replace(/\D/g, '').length !== 9 && 'Enter the 9 digits of your Social Security number', idFront: ask.idDocument && !f.idFront && 'Add a photo of the front', idBack: ask.idDocument && back && !f.idBack && 'Add a photo of the back' };
  const err = (k: keyof Details) => tried && miss[k] || s[k] || undefined;
  const send = () => { setTried(true); if (Object.values(miss).some(Boolean)) return void setTimeout(() => { const e = page.current?.querySelector<HTMLElement>('.err'); e?.scrollIntoView({ block: 'center', behavior: 'smooth' }); e?.parentElement?.querySelector<HTMLElement>('input,select')?.focus({ preventScroll: true }); }); a.run(async () => { await api('/kyc', { body: f }); await refresh(); toast('Profile finished'); nav(next, { replace: true }); }); };
  const ok = (...k: (keyof Details)[]) => k.every(x => !miss[x]);
  const parts = [ask.phone && ok('phone'), ask.address && ok('country', 'address'), ask.dateOfBirth && ok('dateOfBirth'), ask.ssn && ok('ssn'), ask.idDocument && ok('idFront', 'idBack')].filter(Boolean);
  const asked = [ask.phone, ask.address, ask.dateOfBirth, ask.ssn, ask.idDocument].filter(Boolean).length, done = parts.length;
  return <div className="stack slim finish" ref={page}><header className="finish-top"><div className="between"><h1>Finish your profile</h1><Link className="finish-skip" to="/"><X size={16} />Skip for now</Link></div>
    {asked > 0 && <><div className="finish-bar" role="progressbar" aria-label="Profile" aria-valuemin={0} aria-valuemax={asked} aria-valuenow={done}><i style={{ width: `${done / asked * 100}%` }} /></div><p className="mute sm">{done === asked ? 'All done. Tap Finish profile.' : `${done} of ${asked} done`}</p></>}</header>
    {u.kycStatus === 'rejected' && <Notice tone="bad">Please change this: {me.kyc?.reason}</Notice>}<section className="part"><PhotoEdit plain /></section>
    <Form onSubmit={send}>
      {ask.phone && <Part icon={Phone} title="Phone" done={ok('phone')}><Field label="Phone number" error={err('phone')}><input type="tel" autoComplete="tel-national" placeholder="(202) 555-0147" {...bind('phone')} /></Field></Part>}
      {ask.address && <Part icon={MapPin} title="Where you live" done={ok('country', 'address')}><Field label="Country" error={err('country')}><select autoComplete="country-name" {...bind('country')}><option value="">Choose</option>{f.country && !COUNTRIES.includes(f.country) && <option>{f.country}</option>}{COUNTRIES.map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Home address" error={err('address')}><input autoComplete="street-address" maxLength={200} placeholder="Street, city, state and ZIP" {...bind('address')} /></Field></Part>}
      {ask.dateOfBirth && <Part icon={Cake} title="Your birthday" note="You must be 18 or older." done={ok('dateOfBirth')}><Field label="Date of birth" error={err('dateOfBirth')}><input type="date" autoComplete="bday" {...bind('dateOfBirth')} /></Field></Part>}
      {ask.ssn && <Part icon={IdCard} title="Tax ID" note="Stored encrypted. Staff see only the last four digits." done={ok('ssn')}><Field label="Social Security number" error={err('ssn')}><input inputMode="numeric" autoComplete="off" maxLength={11} placeholder="000-00-0000" value={f.ssn} onChange={e => { const d = e.target.value.replace(/\D/g, '').slice(0, 9); set({ ...f, ssn: [d.slice(0, 3), d.slice(3, 5), d.slice(5)].filter(Boolean).join('-') }); }} /></Field></Part>}
      {ask.idDocument && <Part icon={Camera} title="Photo of your ID" note="Lay it flat in good light, with all four corners showing." done={ok('idFront', 'idBack')}><Field label="Your ID"><select {...bind('idType')}>{['Driver’s license', 'State ID', 'Passport'].map(x => <option key={x}>{x}</option>)}</select></Field><div className="id-photos"><IdPhoto side="Front" value={f.idFront} error={err('idFront')} onChange={idFront => set(x => ({ ...x, idFront }))} />{back && <IdPhoto side="Back" value={f.idBack} error={err('idBack')} onChange={idBack => set(x => ({ ...x, idBack }))} />}</div></Part>}
      <ErrorNote e={a.error} /><div className="stick"><Button type="submit" className="full" busy={a.busy}>Finish profile</Button></div></Form></div>;
}
