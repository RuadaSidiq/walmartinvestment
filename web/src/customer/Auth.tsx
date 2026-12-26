import { useState } from 'react';
import { Link } from 'react-router-dom';
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import { Fingerprint } from 'lucide-react';
import { api, useAction } from '../shared/api.ts';
import { Art, Button, ErrorNote, Field, Form, Logo, Notice, useConfig, useToast, Password } from '../shared/ui.tsx';
type Mode = 'login' | 'register' | 'totp' | 'forgot' | 'reset';
export function Auth({ done, start }: { done: () => Promise<void>; start: Mode }) {
  const cfg = useConfig(), toast = useToast(), a = useAction(), [mode, setMode] = useState<Mode>(start);
  const [f, set] = useState({ fullName: '', email: '', password: '', confirmPassword: '', code: '', inviteCode: new URLSearchParams(location.search).get('code') ?? '' });
  const go = (m: Mode) => { a.setError(null); set(x => ({ ...x, code: '', password: '', confirmPassword: '' })); setMode(m); };
  const bind = (k: keyof typeof f) => ({ value: f[k], onChange: (e: any) => set({ ...f, [k]: e.target.value }) }), fe = a.error?.fields ?? {};
  const submit = () => a.run(async () => {
    if (mode === 'login') { const r = await api('/login', { body: { email: f.email, password: f.password } }); return r.mfaRequired ? go('totp') : done(); }
    if (mode === 'totp') { await api('/login/totp', { body: { code: f.code } }); return done(); }
    if (mode === 'register') { await api('/register', { body: f }); return done(); }
    if (mode === 'forgot') { await api('/password/forgot', { body: { email: f.email } }); return go('reset'); }
    await api('/password/reset', { body: { email: f.email, code: f.code, password: f.password } }); toast('Password changed. Sign in with the new one.'); go('login');
  });
  const passkey = () => a.run(async () => {
    const { options, challengeId } = await api('/login/passkey/options', { body: {} });
    const response = await startAuthentication({ optionsJSON: options }).catch(() => null);
    if (response) { await api('/login/passkey', { body: { challengeId, response } }); await done(); }
  });
  const T = { login: ['Welcome back', 'Sign in'], register: ['Open your account', 'Create account'], totp: ['Two-factor code', 'Continue'], forgot: ['Reset your password', 'Send code'], reset: ['Choose a new password', 'Save password'] }[mode];
  const pw = <Field label={mode === 'reset' ? 'New password' : 'Password'} error={fe.password} hint={mode === 'login' ? undefined : 'At least 10 characters with a number.'}><Password autoComplete={mode === 'login' ? 'current-password' : 'new-password'} {...bind('password')} /></Field>;
  return <main className="auth"><section className="auth-art"><Link to="/" aria-label="Home"><Logo light /></Link><div className="field-plan"><Art seed="crestfield" filled={.34} cols={7} rows={9} /></div><p>{cfg.branding.tagline}</p></section>
    <section className="auth-form"><div><h1>{T[0]}</h1>
      {mode === 'reset' && <Notice>{cfg.emailLive ? 'If that email has an account, we have sent it a code. Check spam if it does not arrive.' : 'If that email has an account, a code was created. Email is not set up yet, so ask our team for the code.'}</Notice>}
      {a.error?.code === 'staff_login' ? <Notice tone="warn" action={<a className="btn small primary" href="/admin">Go to admin</a>}>{a.error.message}</Notice> : <ErrorNote e={a.error} />}
      {mode === 'login' && a.error?.code === 'bad_login' && <Notice action={<Link className="btn small primary" to="/register">Create account</Link>}>We moved to a new system on December 26, 2026. If you joined before then, create your account again with the same email.</Notice>}
      <Form onSubmit={submit}>
        {mode === 'register' && <Field label="Full name" error={fe.fullName}><input autoComplete="name" {...bind('fullName')} /></Field>}
        {mode !== 'totp' && mode !== 'reset' && <Field label="Email address" error={fe.email}><input type="email" autoComplete="email" {...bind('email')} /></Field>}
        {(mode === 'totp' || mode === 'reset') && <Field label="6-digit code" error={fe.code}><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} {...bind('code')} /></Field>}
        {mode !== 'totp' && mode !== 'forgot' && pw}
        {mode === 'register' && <Field label="Confirm password" error={fe.confirmPassword ?? (f.confirmPassword.length >= f.password.length && f.confirmPassword !== f.password ? 'The passwords do not match' : undefined)}><Password autoComplete="new-password" {...bind('confirmPassword')} /></Field>}
        {mode === 'register' && cfg.invite && <Field label="Invite code" error={fe.inviteCode} hint="From the person who invited you"><input autoCapitalize="characters" autoComplete="off" spellCheck={false} {...bind('inviteCode')} /></Field>}
        <Button type="submit" busy={a.busy} className="full">{T[1]}</Button>
        {mode === 'login' && browserSupportsWebAuthn() && <Button kind="ghost" onClick={passkey} disabled={a.busy} className="full"><Fingerprint size={18} />Use fingerprint or face</Button>}
      </Form>
      <p className="auth-alt">{mode === 'login' ? <><Link className="link" to="/register">Create an account</Link><button className="link" onClick={() => go('forgot')}>Forgot password?</button></> : mode === 'register' ? <Link className="link" to="/login">Back to sign in</Link> : <button className="link" onClick={() => go('login')}>Back to sign in</button>}</p>
      {cfg.support.email && <p className="auth-help">Need help? <a className="link" href={'mailto:' + cfg.support.email}>{cfg.support.email}</a></p>}
    </div></section></main>;
}
