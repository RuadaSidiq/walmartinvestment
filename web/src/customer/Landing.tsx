import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useApi } from '../shared/api.ts';
import { Logo, useConfig } from '../shared/ui.tsx';
import { money, rate, rateNote, term } from '../shared/format.ts';
import { Ways } from './Support.tsx';
/** Public front page. Every claim here is something the app does today; the plans are live data. */
export function Landing() {
  const cfg = useConfig(), q = useApi('/public/products'), plans = q.data?.rows ?? [];
  return <div className="land">
    <header className="land-top"><Logo /><nav><a href="#how">How it works</a>{plans.length > 0 && <a href="#plans">Plans</a>}<a href="#safety">Safety</a><Link to="/login">Sign in</Link><Link className="btn primary small" to="/register">Open account</Link></nav></header>
    <section className="land-hero"><div className="say"><h1>Send, save and invest from one account</h1><p>{cfg.brand} lets you pay people by name, keep track of every payment, and put money into plans with clear terms.</p><div className="row"><Link className="btn primary" to="/register">Open an account</Link><Link className="btn ghost" to="/login">Sign in</Link></div></div>
      <div className="land-shot"><img src="/shots/home.webp" width="390" height="780" alt="The app on a phone, with the balance, four actions and recent payments" /></div></section>
    <section className="land-how" id="how"><h2>How it works</h2><ol><li><h3>Open your account</h3><p>Sign up with your name, email and phone number. We approve it before your first payment.</p></li><li><h3>Find the person</h3><p>Type a name, check the picture, and enter the amount.</p></li><li><h3>Confirm with your PIN</h3><p>Money between {cfg.brand} customers arrives straight away. You both get a notification.</p></li></ol></section>
    {plans.length > 0 && <section className="land-open" id="plans"><div><h2>Plans open now</h2><p>You see the rate, the length and the payment dates before you agree to anything.</p></div><div><ul className="panel">{plans.slice(0, 4).map((p: any) => <li key={p.id}><Link to="/register"><span><b>{p.name}</b><small>{term(p)}, from {money(p.min_amount).replace('.00', '')}</small></span><span className="r"><b className="num">{rate(p)}</b><small>{rateNote(p)}</small></span><ChevronRight size={18} /></Link></li>)}</ul><p className="fine">Projected rates are not guaranteed. You could receive less than projected.</p></div></section>}
    <section className="land-safe" id="safety"><h2>Your account, under your control</h2><dl><div><dt>Every payment needs your PIN</dt><dd>You can also sign in with your fingerprint or face, and add a second code.</dd></div><div><dt>Every movement has a record</dt><dd>Each payment comes with a reference and a receipt. Staff cannot type in a new balance.</dd></div><div><dt>You decide who finds you</dt><dd>People see only your name, picture and the last four characters of your account number.</dd></div></dl></section>
    {(cfg.support.email || cfg.support.phone) && <section className="land-help" id="support"><div><h2>Talk to us</h2><p>Questions about an account or a payment? Our team will help.</p></div><Ways s={cfg.support} /></section>}
    <section className="land-end"><h2>Ready to start?</h2><Link className="btn accent" to="/register">Open an account</Link></section>
    <footer className="land-foot"><Logo /><p>{cfg.brand} is not a bank. Investments can return less than projected.</p></footer></div>;
}
