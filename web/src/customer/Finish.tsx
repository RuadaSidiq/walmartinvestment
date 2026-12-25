import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, useAction } from '../shared/api.ts';
import { Button, ErrorNote, Field, Form, Notice, useConfig, useToast } from '../shared/ui.tsx';
import { TestId } from '../shared/TestId.tsx';
import { day } from '../shared/format.ts';
import { useMe } from './App.tsx';
const SKIP = new Set(['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ']);
const COUNTRIES = (() => { const d = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' }), s = new Set<string>(); for (let i = 0; i < 676; i++) { const c = String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26), n = !SKIP.has(c) && d.of(c); if (n) s.add(n); } return [...s].sort((a, b) => a.localeCompare(b)); })();
export const needsProfile = (u: any) => !['pending', 'approved'].includes(u.kycStatus);
/** Shown in place of any form that would move money. The server refuses as well. */
export function NeedProfile({ next }: { next: string }) {
  return <Notice tone="warn" action={<Link className="btn small ghost" to={'/finish-profile?next=' + encodeURIComponent(next)}>Finish profile</Link>}>Finish your profile before your first transaction. It takes about two minutes.</Notice>;
}
const SSN = /^000-?\d{2}-?\d{4}$/, dash = (s: string) => { const d = s.replace(/\D/g, '').slice(0, 9); return [d.slice(0, 3), d.slice(3, 5), d.slice(5)].filter(Boolean).join('-'); };
export function Finish() {
  const { me, refresh } = useMe(), u = me.user, cfg = useConfig(), a = useAction(), toast = useToast(), nav = useNavigate(), [sp] = useSearchParams(), [tried, setTried] = useState(false);
  const want = sp.get('next') ?? '/', next = /^\/(?![/\\])/.test(want) ? want : '/';
  const [f, set] = useState({ country: u.country ?? '', address: u.address ?? '', dateOfBirth: u.dateOfBirth ?? '', documentType: cfg.kyc.documentTypes[0] as string, idFront: false, idBack: false, ssn: '' });
  const bind = (k: 'country' | 'address' | 'dateOfBirth' | 'documentType') => ({ value: f[k], onChange: (e: any) => set({ ...f, [k]: e.target.value }) }), s = a.error?.fields ?? {};
  if (!needsProfile(u)) return <div className="stack slim"><h1>Your profile is finished</h1><p>{u.kycStatus === 'approved' ? 'Your details are approved.' : 'Our team is reviewing your details. You can already send and add money. Investing and withdrawals open once you are approved.'}</p><div><Link className="btn primary" to="/">Go home</Link></div></div>;
  const miss = { country: !f.country && 'Choose your country', address: f.address.trim().length < 5 && 'Enter your address', dateOfBirth: !f.dateOfBirth && 'Enter your date of birth', idFront: !f.idFront && 'Add the front', idBack: !f.idBack && 'Add the back', ssn: !SSN.test(f.ssn) && 'Use a made-up number that starts with 000' };
  const err = (k: keyof typeof miss) => tried && miss[k] || s[k] || undefined;
  // Checked here first, so a real number typed by mistake never leaves this device.
  const send = () => { setTried(true); if (Object.values(miss).some(Boolean)) return; a.run(async () => { await api('/kyc', { body: f }); await refresh(); toast('Profile finished'); nav(next, { replace: true }); }); };
  const card = { name: `${u.firstName} ${u.lastName}`, type: f.documentType, country: f.country || 'Country', born: f.dateOfBirth ? day(f.dateOfBirth) : 'Date of birth' };
  return <div className="stack slim finish"><div className="between"><h1>Finish your profile</h1><Link className="link" to="/">Skip for now</Link></div><p>You can look around without this, but you need it before your first transaction.</p>
    {u.kycStatus === 'rejected' && <Notice tone="bad">Not approved: {me.kyc?.reason}</Notice>}<Notice tone="warn">This is a demo. Do not enter a real SSN or real ID details. We draw a test ID for you.</Notice>
    <Form onSubmit={send}><Field label="Country" error={err('country')}><select autoComplete="country-name" {...bind('country')}><option value="">Choose</option>{f.country && !COUNTRIES.includes(f.country) && <option>{f.country}</option>}{COUNTRIES.map(c => <option key={c}>{c}</option>)}</select></Field>
      <Field label="Physical address" error={err('address')} hint="Street, city and postcode. A made-up one is fine."><textarea rows={2} maxLength={200} {...bind('address')} /></Field><Field label="Date of birth" error={err('dateOfBirth')} hint="You must be 18 or older"><input type="date" {...bind('dateOfBirth')} /></Field>
      <Field label="ID type"><select {...bind('documentType')}>{cfg.kyc.documentTypes.map((d: string) => <option key={d}>{d}</option>)}</select></Field>
      <div className="id-sides">{(['front', 'back'] as const).map(side => { const k = side === 'front' ? 'idFront' : 'idBack', e = err(k); return <div key={side}><b>ID {side}</b>{f[k] ? <TestId side={side} {...card} /> : <div className="id-empty"><Button small kind="ghost" onClick={() => set({ ...f, [k]: true })}>Add test ID {side}</Button></div>}{e && <small className="err" role="alert">{e}</small>}</div>; })}</div>
      <Field label="SSN (made-up)" error={err('ssn')} hint="Starts with 000, which no real SSN does. We keep only the last 4 digits."><input inputMode="numeric" autoComplete="off" placeholder="000-12-3456" value={f.ssn} onChange={e => set({ ...f, ssn: dash(e.target.value) })} /></Field>
      <ErrorNote e={a.error} /><div className="row"><Button type="submit" busy={a.busy}>Finish profile</Button><Link className="btn ghost" to="/">Skip for now</Link></div></Form></div>;
}
