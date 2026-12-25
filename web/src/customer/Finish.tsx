import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, useAction } from '../shared/api.ts';
import { Button, ErrorNote, Field, Form, Notice, useToast } from '../shared/ui.tsx';
import { useMe } from './App.tsx';
import { PhotoEdit } from './Extras.tsx';
const SKIP = new Set(['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ']);
const COUNTRIES = (() => { const d = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' }), s = new Set<string>(); for (let i = 0; i < 676; i++) { const c = String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26), n = !SKIP.has(c) && d.of(c); if (n) s.add(n); } return [...s].sort((a, b) => a.localeCompare(b)); })();
export const needsProfile = (u: any) => !['pending', 'approved'].includes(u.kycStatus);
export const notReady = (u: any) => u.kycStatus !== 'approved';
/** Shown in place of any form that would move money. The server refuses as well. This is the only place approval is mentioned. */
export function NeedProfile({ next }: { next: string }) {
  if (!needsProfile(useMe().me.user)) return <Notice>Your account is waiting for approval. We will tell you as soon as you can start.</Notice>;
  return <Notice tone="warn" action={<Link className="btn small ghost" to={'/finish-profile?next=' + encodeURIComponent(next)}>Finish profile</Link>}>Finish your profile before your first transaction. It takes a minute.</Notice>;
}
export function Finish() {
  const { me, refresh } = useMe(), u = me.user, a = useAction(), toast = useToast(), nav = useNavigate(), [sp] = useSearchParams(), [tried, setTried] = useState(false);
  const want = sp.get('next') ?? '/', next = /^\/(?![/\\])/.test(want) ? want : '/';
  const [f, set] = useState({ country: u.country ?? '', address: u.address ?? '', dateOfBirth: u.dateOfBirth ?? '' });
  const bind = (k: keyof typeof f) => ({ value: f[k], onChange: (e: any) => set({ ...f, [k]: e.target.value }) }), s = a.error?.fields ?? {};
  if (!needsProfile(u)) return <div className="stack slim"><h1>Your profile is finished</h1><p>Thank you. We have everything we need.</p><div><Link className="btn primary" to="/">Go home</Link></div></div>;
  const miss = { country: !f.country && 'Choose your country', address: f.address.trim().length < 5 && 'Enter your address', dateOfBirth: !f.dateOfBirth && 'Enter your date of birth' };
  const err = (k: keyof typeof miss) => tried && miss[k] || s[k] || undefined;
  const send = () => { setTried(true); if (Object.values(miss).some(Boolean)) return; a.run(async () => { await api('/kyc', { body: f }); await refresh(); toast('Profile finished'); nav(next, { replace: true }); }); };
  return <div className="stack slim finish"><div className="between"><h1>Finish your profile</h1><Link className="link" to="/">Skip for now</Link></div>
    {u.kycStatus === 'rejected' && <Notice tone="bad">Please change this: {me.kyc?.reason}</Notice>}<PhotoEdit plain />
    <Form onSubmit={send}><Field label="Country" error={err('country')}><select autoComplete="country-name" {...bind('country')}><option value="">Choose</option>{f.country && !COUNTRIES.includes(f.country) && <option>{f.country}</option>}{COUNTRIES.map(c => <option key={c}>{c}</option>)}</select></Field>
      <Field label="Home address" error={err('address')}><input autoComplete="street-address" maxLength={200} {...bind('address')} /></Field><Field label="Date of birth" error={err('dateOfBirth')} hint="You must be 18 or older"><input type="date" autoComplete="bday" {...bind('dateOfBirth')} /></Field>
      <ErrorNote e={a.error} /><Button type="submit" className="full" busy={a.busy}>Finish profile</Button></Form></div>;
}
