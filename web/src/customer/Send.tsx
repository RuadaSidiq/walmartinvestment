import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BadgeCheck, Check, ChevronRight, Download, Search } from 'lucide-react';
import { api, newKey, useAction, useApi } from '../shared/api.ts';
import { Avatar, Button, ErrorNote, Field, Form, Loaded, Notice, Rows, useConfig, useDebounced } from '../shared/ui.tsx';
import { cents, money, time } from '../shared/format.ts';
import { useMe } from './App.tsx';
import { NeedProfile, notReady } from './Finish.tsx';
import { Flow, NeedPin, Payment } from './Money.tsx';
import { AmountPad, PinPad } from './Pad.tsx';
import { NudgePush } from './Extras.tsx';
type Person = { id: string; name: string; photo: string | null; verified: boolean; tail: string };
const Who = ({ p }: { p: Person }) => <><b>{p.name}{p.verified && <BadgeCheck size={16} aria-label="Approved profile" />}</b><small>Account ending {p.tail}</small></>;
const People = ({ rows, pick }: { rows: Person[]; pick: (p: Person) => void }) => <ul className="people">{rows.map(p => <li key={p.id}><button type="button" onClick={() => pick(p)}><Avatar name={p.name} photo={p.photo} size={46} /><span><Who p={p} /></span><ChevronRight size={18} /></button></li>)}</ul>;
function Pick({ pick, other }: { pick: (p: Person) => void; other: (m: 'momo' | 'bank') => void }) {
  const [q, setQ] = useState(''), term = useDebounced(q.trim(), 220), list = useApi('/people'), opt = useApi('/payment-options');
  const found = useApi(term.length > 1 ? '/people/search?q=' + encodeURIComponent(term) : null), typing = q.trim().length > 1, ready = term === q.trim() && !found.loading;
  return <div className="stack slim send-pick"><h1>Send money</h1>
    <div className="find"><Search size={19} aria-hidden /><input type="search" aria-label="Who to pay" placeholder="Name, email, phone or account" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="search" value={q} onChange={e => setQ(e.target.value)} /></div>
    <div aria-live="polite" aria-busy={typing && !ready}>{typing && (found.error ? <ErrorNote e={found.error} /> : found.data?.rows.length ? <People rows={found.data.rows} pick={pick} /> : ready && <p className="mute">No one matches “{term}”. Check the spelling, or try their email or account number.</p>)}</div>
    {!typing && <Loaded q={list}>{d => <>{d.recent.length > 0 && <section><h2>Recent</h2><ul className="faces">{d.recent.map((p: Person) => <li key={p.id}><button type="button" aria-label={p.name} onClick={() => pick(p)}><Avatar name={p.name} photo={p.photo} size={60} /><span>{p.name.split(' ')[0]}</span></button></li>)}</ul></section>}
      {d.suggested.length > 0 && <section><h2>Saved</h2><People rows={d.suggested} pick={pick} /></section>}
      <section><h2>Someone else</h2><ul className="people ways">{([['momo', 'Mobile money'], ['bank', 'Bank account']] as const).map(([m, l]) => { const joined = opt.data?.connected[m], off = joined && !opt.data.methods['transfer_' + m]; return <li key={m}><button type="button" disabled={!joined || off} onClick={() => other(m)}><span><b>{l}</b>{opt.data && !joined ? <small>{m === 'bank' ? 'No bank is connected yet' : 'Not connected yet'}</small> : off ? <small>Not available right now</small> : m === 'bank' && joined && <small>Up to 7 business days</small>}</span><ChevronRight size={18} /></button></li>; })}</ul></section></>}</Loaded>}</div>;
}
function Pay({ to, back, again }: { to: Person; back: () => void; again: () => void }) {
  const { me, refresh } = useMe(), cfg = useConfig(), ov = useApi('/overview'), a = useAction(), first = to.name.split(' ')[0];
  const [step, setStep] = useState(1), [amt, setAmt] = useState(''), [note, setNote] = useState(''), [quote, setQuote] = useState<any>(null), [pin, setPin] = useState(''), [key, setKey] = useState(newKey), [done, setDone] = useState<any>(null);
  const c = cents(amt), have = ov.data?.available, short = c && have !== undefined && c > have ? `You have ${money(have)} available` : c && c > me.limits.perTx ? `Your limit for one payment is ${money(me.limits.perTx)}` : undefined;
  const review = () => c && a.run(async () => { setQuote(await api('/fees/quote', { body: { kind: 'transfer_internal', amount: c } })); setKey(newKey()); setPin(''); setStep(2); scrollTo(0, 0); });
  const pay = (confirmDuplicate = false) => a.run(async () => { setDone(await api('/transfers', { key, body: { method: 'internal', to: to.id, amount: quote.amount, note, pin, confirmDuplicate } })); scrollTo(0, 0); refresh(); });
  useEffect(() => { if (a.error && a.error.code !== 'possible_duplicate' && step === 2) setPin(''); }, [a.error]);
  if (done) return <div className="stack slim sent"><div className="sent-top"><span className="sent-face"><Avatar name={to.name} photo={to.photo} size={88} /><i><Check size={20} strokeWidth={3} /></i></span><h1>{money(done.amount)} sent to {first}</h1><p>Your balance is now <b className="num">{money(done.balance)}</b></p></div>
    {cfg.emailLive && me.user.emailVerified ? <p className="mute center">A receipt is on its way to {me.user.email}. {first} was notified too.</p> : <Notice action={!me.user.emailVerified && <Link className="btn small ghost" to="/profile#contact">Verify email</Link>}>{me.user.emailVerified ? 'Email receipts are not set up yet.' : 'Verify your email address to get receipts by email.'} {first} was notified in the app.</Notice>}
    <Rows items={[...(done.note ? [['Note', done.note] as [string, string]] : []), ['Fee', done.fee ? money(done.fee) : 'Free'], ['Arrived', 'Instantly'], ['Date', time(done.createdAt)], ['Reference', done.reference]]} /><NudgePush />
    <div className="two-btn"><Button kind="ghost" onClick={again}>Send another</Button><Link className="btn primary" to="/">Done</Link></div><a className="btn ghost full" href={`/api/transactions/${done.id}/receipt.pdf`} download><Download size={18} />Download receipt</a></div>;
  return <Flow bare title={step === 1 ? 'Send money' : 'Check and send'} back={() => { a.setError(null); if (step === 1) back(); else setStep(1); }}>
    {!me.user.hasPin && <NeedPin />}<div className="to"><Avatar name={to.name} photo={to.photo} size={step === 1 ? 60 : 72} /><div><Who p={to} /></div></div>
    {step === 1 ? <Form className="pay" onSubmit={review}><Field label="Amount" error={short} hint={have !== undefined && `${money(have)} available`}><AmountPad autoFocus value={amt} onChange={setAmt} /></Field>
      <Field label="Note (optional)"><input maxLength={140} placeholder="What is it for?" enterKeyHint="done" value={note} onChange={e => setNote(e.target.value)} /></Field><ErrorNote e={a.error} /><div className="stick"><Button type="submit" className="full" busy={a.busy} disabled={!c || !!short}>{c ? `Continue with ${money(c)}` : 'Enter an amount'}</Button></div></Form>
    : <Form className="pay" onSubmit={() => pay()}><Rows items={[['You send', <b className="total">{money(quote.amount)}</b>], ['Fee', quote.fee ? money(quote.fee) : 'Free'], ...(have !== undefined ? [['Balance after', money(have - quote.total)] as [string, string]] : []), ...(note ? [['Note', note] as [string, string]] : [])]} />
      <Field label="Transaction PIN"><PinPad autoFocus value={pin} onChange={setPin} /></Field><ErrorNote e={a.error} />
      <div className="stick">{a.error?.code === 'possible_duplicate' ? <Button className="full" busy={a.busy} onClick={() => pay(true)}>Send again anyway</Button> : <Button type="submit" className="full" busy={a.busy} disabled={pin.length !== 4 || !me.user.hasPin}>Send {money(quote.amount)}</Button>}</div></Form>}</Flow>;
}
export function Send() {
  const { me } = useMe(), [sp, setSp] = useSearchParams(), [to, setTo] = useState<Person | null>(null), [other, setOther] = useState<'momo' | 'bank' | null>(null), [n, setN] = useState(0);
  const asked = sp.get('to'), direct = useApi<Person>(asked && !notReady(me.user) ? '/people/' + encodeURIComponent(asked) : null), who = to ?? direct.data;
  const reset = () => { setTo(null); setOther(null); setN(n + 1); if (asked) setSp({}, { replace: true }); };
  if (notReady(me.user)) return <Flow title="Send money"><NeedProfile next="/send" /></Flow>;
  if (me.user.restrictions.includes('send')) return <Flow title="Send money"><Notice tone="warn">Sending is turned off on your account. <Link className="link" to="/support">Contact support</Link></Notice></Flow>;
  if (other) return <Payment key={n} method={other} leave={reset} />;
  if (asked && !who) return direct.error ? <Flow title="Send money" back={reset}><ErrorNote e={direct.error} /></Flow> : <Loaded q={direct}>{() => null}</Loaded>;
  return who ? <Pay key={who.id + n} to={who} back={reset} again={reset} /> : <Pick key={n} pick={p => { setTo(p); scrollTo(0, 0); }} other={setOther} />;
}
