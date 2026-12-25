import { useState } from 'react';
import { Link } from 'react-router-dom';
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import { Fingerprint } from 'lucide-react';
import { api, useAction } from '../shared/api.ts';
import { Art, Button, Check2, ErrorNote, Field, Form, Logo, Notice, useConfig, useToast } from '../shared/ui.tsx';
type Mode = 'login' | 'register' | 'totp' | 'forgot' | 'reset';
export function Auth({ done, start }: { done: () => Promise<void>; start: Mode }) {
  const cfg = useConfig(), toast = useToast(), a = useAction(), [mode, setMode] = useState<Mode>(start), [agree, setAgree] = useState(false);
  const [f, set] = useState({ fullName: '', email: '', password: '', confirmPassword: '', code: '' });
  const go = (m: Mode) => { a.setError(null); set(x => ({ ...x, code: '', password: '', confirmPassword: '' })); setMode(m); };
  const bind = (k: keyof typeof f) => ({ value: f[k], onChange: (e: any) => set({ ...f, [k]: e.target.value }) }), fe = a.error?.fields ?? {};
  const submit = () => a.run(async () => {
    if (mode === 'login') { const r = await api('/login', { body: { email: f.email, password: f.password } }); return r.mfaRequired ? go('totp') : done(); }
    if (mode === 'totp') { await api('/login/totp', { body: { code: f.code } }); return done(); }
    if (mode === 'register') { await api('/register', { body: f }); toast('Account created'); return done(); }
    if (mode === 'forgot') { await api('/password/forgot', { body: { email: f.email } }); return go('reset'); }
    await api('/password/reset', { body: { email: f.email, code: f.code, password: f.password } }); toast('Password changed. Sign in with the new one.'); go('login');
  });
  const passkey = () => a.run(async () => {
    const { options, challengeId } = await api('/login/passkey/options', { body: {} });
    const response = await startAuthentication({ optionsJSON: options }).catch(() => null);
    if (response) { await api('/login/passkey', { body: { challengeId, response } }); await done(); }
  });
  const T = { login: ['Welcome back', 'Sign in'], register: ['Open your account', 'Create account'], totp: ['Two-factor code', 'Continue'], forgot: ['Reset your password', 'Send code'], reset: ['Choose a new password', 'Save password'] }[mode];
  const pw = <Field label={mode === 'reset' ? 'New password' : 'Password'} error={fe.password} hint={mode === 'login' ? undefined : 'At least 10 characters with a number. Do not reuse a real password.'}><input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} {...bind('password')} /></Field>;
  return <main className="auth"><section className="auth-art"><Link to="/" aria-label="Home"><Logo light /></Link><div className="field-plan"><Art seed="crestfield" filled={.34} cols={7} rows={9} /></div><p>{cfg.branding.tagline} Balances, payments and returns here are simulated.</p></section>
    <section className="auth-form"><div><h1>{T[0]}</h1>
      {mode === 'register' && <Notice tone="warn">This is a demo. Use made-up details, not your real ID or bank information.</Notice>}
      {mode === 'reset' && <Notice>{cfg.emailLive ? 'If that email has an account, we have sent it a code. Check spam if it does not arrive.' : 'If that email has an account, a code was created. This demo does not send email, so ask an administrator for the code from the message outbox.'}</Notice>}
      <ErrorNote e={a.error} />
      <Form onSubmit={submit}>
        {mode === 'register' && <Field label="Full name" error={fe.fullName}><input autoComplete="name" {...bind('fullName')} /></Field>}
        {mode !== 'totp' && mode !== 'reset' && <Field label="Email address" error={fe.email}><input type="email" autoComplete="email" {...bind('email')} /></Field>}
        {(mode === 'totp' || mode === 'reset') && <Field label="6-digit code" error={fe.code}><input inputMode="numeric" autoComplete="one-time-code" maxLength={6} {...bind('code')} /></Field>}
        {mode !== 'totp' && mode !== 'forgot' && pw}
        {mode === 'register' && <Field label="Confirm password" error={fe.confirmPassword ?? (f.confirmPassword.length >= f.password.length && f.confirmPassword !== f.password ? 'The passwords do not match' : undefined)}><input type="password" autoComplete="new-password" {...bind('confirmPassword')} /></Field>}
        {mode === 'register' && <Check2 checked={agree} onChange={setAgree}>I understand this is a demo and that no balance shown here is real money.</Check2>}
        <Button type="submit" busy={a.busy} disabled={mode === 'register' && !agree} className="full">{T[1]}</Button>
        {mode === 'login' && browserSupportsWebAuthn() && <Button kind="ghost" onClick={passkey} disabled={a.busy} className="full"><Fingerprint size={18} />Use fingerprint or face</Button>}
      </Form>
      <p className="auth-alt">{mode === 'login' ? <><Link className="link" to="/register">Create an account</Link><button className="link" onClick={() => go('forgot')}>Forgot password?</button></> : mode === 'register' ? <Link className="link" to="/login">Back to sign in</Link> : <button className="link" onClick={() => go('login')}>Back to sign in</button>}</p>
    </div></section></main>;
}
