import { Link } from 'react-router-dom';
import { useApi } from '../shared/api.ts';
import { Art, Logo, useConfig } from '../shared/ui.tsx';
import { FREQ, money, rate, rateNote, term } from '../shared/format.ts';
import { Risk } from './Invest.tsx';
// Public front page. Product rows are live data and the pictures are captures of the app itself.
export function Landing() {
  const cfg = useConfig(), q = useApi('/public/products');
  return <div className="land">
    <header className="land-top"><Logo /><nav><a href="#open">Opportunities</a><a href="#books">How it is recorded</a><Link to="/login">Sign in</Link><Link className="btn primary small" to="/register">Open an account</Link></nav></header>
    <section className="land-hero"><div className="say"><h1>Send money, put some aside, and see exactly what it is doing.</h1><p>{cfg.brand} is a wallet and an investment account in one. This is a working demonstration: every balance, payment and return is simulated.</p><Link className="btn primary" to="/register">Open a demo account</Link></div>
      <div className="shots"><img className="desk" src="/shots/portfolio.webp" width="1280" height="820" alt="An investment page showing principal, projected, accrued and paid returns as separate figures" /><img className="phone" src="/shots/home.webp" width="390" height="780" alt="The wallet on a phone, with the available balance above recent activity" /></div></section>
    <section className="land-open" id="open"><header><h2>Open to investment now</h2><p>Shaded plots show how much of each opportunity has been taken up.</p></header>
      <ol>{(q.data?.rows ?? []).map((p: any) => <li key={p.id}><div className="plate"><Art id={p.image_id} seed={p.name} filled={p.taken / p.capacity} /></div><div className="what"><h3>{p.name}</h3><p>{p.description}</p></div><dl><div><dt>Rate</dt><dd>{rate(p)} <small>{rateNote(p)}</small></dd></div><div><dt>Term</dt><dd>{term(p)}</dd></div><div><dt>Paid</dt><dd>{FREQ[p.frequency]}</dd></div><div><dt>From</dt><dd>{money(p.min_amount).replace('.00', '')}</dd></div></dl><Risk r={p.risk} /></li>)}</ol>
      <p className="fine">Projected returns are illustrations and are not guaranteed. You could receive less.</p></section>
    <section className="land-books" id="books"><div><h2>Every payment is written down twice.</h2><p>When you send $50, one account goes down and another goes up by the same amount. If the two sides do not match, the payment is refused. Nobody can type a new balance in, including our own staff.</p></div>
      <table><caption>A $50.00 mobile money transfer with an $0.88 fee</caption><thead><tr><th>Account</th><th className="n">Out</th><th className="n">In</th></tr></thead><tbody><tr><td>Your wallet</td><td className="n">50.88</td><td /></tr><tr><td>Payments in transit</td><td /><td className="n">50.88</td></tr><tr className="rule"><td>Payments in transit</td><td className="n">50.88</td><td /></tr><tr><td>Paid to recipient</td><td /><td className="n">50.00</td></tr><tr><td>Fee revenue</td><td /><td className="n">0.88</td></tr></tbody><tfoot><tr><td>Totals</td><td className="n">101.76</td><td className="n">101.76</td></tr></tfoot></table></section>
    <section className="land-three"><h2>Three figures we never mix up</h2><dl><div><dt>Projected</dt><dd>What the terms would produce if everything goes to plan. An estimate, labelled as one.</dd></div><div><dt>Accrued</dt><dd>What has built up day by day so far. Owed, but not yet in your wallet.</dd></div><div><dt>Paid</dt><dd>What has actually arrived. This is the only figure we call earnings.</dd></div></dl></section>
    <footer className="land-foot"><Logo light /><p>{cfg.demoLabel}. {cfg.brand} is a software demonstration. It is not a bank or a licensed investment business, and it does not take deposits.</p><address>{cfg.support.email}<br />{cfg.support.hours}</address></footer></div>;
}
