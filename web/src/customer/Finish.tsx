import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, useAction } from '../shared/api.ts';
import { Camera, Check } from 'lucide-react';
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
function IdPhoto({ side, value, error, onChange }: { side: string; value: string; error?: string; onChange: (v: string) => void }) {
  const a = useAction();
  return <div className="id-photo"><label className={value ? 'has' : ''}>{value ? <img src={'data:image/jpeg;base64,' + value} alt={'Your ID, ' + side} /> : <Camera size={24} />}<span>{value ? <><Check size={16} />{side} added</> : side + ' of your ID'}</span><input type="file" accept="image/*" aria-label={side + ' of your ID'} onChange={e => { const f = e.target.files?.[0]; if (f) a.run(async () => onChange(await shrinkPage(f))); }} /></label>{(error || a.error) && <small className="err" role="alert">{a.error?.message ?? error}</small>}</div>;
}
/** Asks only for what administrators have switched on. */
export function Finish() {
  const { me, refresh } = useMe(), u = me.user, ask = me.ask, a = useAction(), toast = useToast(), nav = useNavigate(), [sp] = useSearchParams(), [tried, setTried] = useState(false);
  const want = sp.get('next') ?? '/', next = /^\/(?![/\\])/.test(want) ? want : '/';
  const [f, set] = useState<Details>({ phone: tel(u.phone), country: u.country ?? 'United States', address: u.address ?? '', dateOfBirth: u.dateOfBirth ?? '', ssn: '', idType: 'Driver’s license', idFront: '', idBack: '' });
  const bind = (k: keyof Details) => ({ value: f[k], onChange: (e: any) => set({ ...f, [k]: e.target.value }) }), s = a.error?.fields ?? {}, back = f.idType !== 'Passport';
  if (!needsProfile(u)) return <div className="stack slim"><h1>Your profile is finished</h1><p>Thank you. We have everything we need.</p><div><Link className="btn primary" to="/">Go home</Link></div></div>;
  const miss: Partial<Record<keyof Details, string | false>> = { phone: ask.phone && f.phone.replace(/\D/g, '').length < 9 && 'Enter your phone number', country: ask.address && !f.country && 'Choose your country', address: ask.address && f.address.trim().length < 5 && 'Enter your address', dateOfBirth: ask.dateOfBirth && !f.dateOfBirth && 'Enter your date of birth',
    ssn: ask.ssn && f.ssn.replace(/\D/g, '').length !== 9 && 'Enter the 9 digits of your Social Security number', idFront: ask.idDocument && !f.idFront && 'Add a photo of the front', idBack: ask.idDocument && back && !f.idBack && 'Add a photo of the back' };
  const err = (k: keyof Details) => tried && miss[k] || s[k] || undefined;
  const send = () => { setTried(true); if (Object.values(miss).some(Boolean)) return; a.run(async () => { await api('/kyc', { body: f }); await refresh(); toast('Profile finished'); nav(next, { replace: true }); }); };
  return <div className="stack slim finish"><div className="between"><h1>Finish your profile</h1><Link className="link" to="/">Skip for now</Link></div>
    {u.kycStatus === 'rejected' && <Notice tone="bad">Please change this: {me.kyc?.reason}</Notice>}<PhotoEdit plain />
    <Form onSubmit={send}>{ask.phone && <Field label="Phone number" error={err('phone')}><input type="tel" autoComplete="tel-national" placeholder="(202) 555-0147" {...bind('phone')} /></Field>}
      {ask.address && <><Field label="Country" error={err('country')}><select autoComplete="country-name" {...bind('country')}><option value="">Choose</option>{f.country && !COUNTRIES.includes(f.country) && <option>{f.country}</option>}{COUNTRIES.map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Home address" error={err('address')}><input autoComplete="street-address" maxLength={200} {...bind('address')} /></Field></>}
      {ask.dateOfBirth && <Field label="Date of birth" error={err('dateOfBirth')} hint="You must be 18 or older"><input type="date" autoComplete="bday" {...bind('dateOfBirth')} /></Field>}
      {ask.ssn && <Field label="Social Security number" error={err('ssn')}><input inputMode="numeric" autoComplete="off" maxLength={11} placeholder="000-00-0000" value={f.ssn} onChange={e => { const d = e.target.value.replace(/\D/g, '').slice(0, 9); set({ ...f, ssn: [d.slice(0, 3), d.slice(3, 5), d.slice(5)].filter(Boolean).join('-') }); }} /></Field>}
      {ask.idDocument && <><Field label="Your ID"><select {...bind('idType')}>{['Driver’s license', 'State ID', 'Passport'].map(x => <option key={x}>{x}</option>)}</select></Field><div className="id-photos"><IdPhoto side="Front" value={f.idFront} error={err('idFront')} onChange={idFront => set(x => ({ ...x, idFront }))} />{back && <IdPhoto side="Back" value={f.idBack} error={err('idBack')} onChange={idBack => set(x => ({ ...x, idBack }))} />}</div></>}
      <ErrorNote e={a.error} /><Button type="submit" className="full" busy={a.busy}>Finish profile</Button></Form></div>;
}
