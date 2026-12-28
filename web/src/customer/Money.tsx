import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Copy, Download, Landmark, Trash2 } from 'lucide-react';
import { api, newKey, useAction, useApi } from '../shared/api.ts';
import { amountError, Button, Check2, ErrorNote, Field, Form, Loaded, Notice, Rows, Spinner, useConfig, useToast } from '../shared/ui.tsx';
import { cents, day, money } from '../shared/format.ts';
import { TxDetails } from './Activity.tsx';
import { useMe } from './App.tsx';
import { BankPick, type Bank } from './BankPick.tsx';
import { AmountPad, PinPad } from './Pad.tsx';
import { PinModal } from './Extras.tsx';
import { NeedProfile, notReady } from './Finish.tsx';
export function NeedPin() { const [open, setOpen] = useState(false); return <><Notice tone="warn" action={<Button small kind="ghost" onClick={() => setOpen(true)}>Create PIN</Button>}>You need a transaction PIN before you can authorise payments.</Notice>{open && <PinModal close={() => setOpen(false)} />}</>; }
/** A focused task. On a phone the tab bar steps aside once there is somewhere to go back to. */
export function Flow({ title, step, of, back, bare, children }: { title: string; step?: number; of?: number; back?: () => void; bare?: boolean; children: ReactNode }) {
  useEffect(() => { if (!back) return; document.body.classList.add('in-flow'); return () => document.body.classList.remove('in-flow'); }, [!back]);
  return <div className="stack slim"><div className="flow-head">{back && <button className="icon-btn" aria-label="Back" onClick={back}><ArrowLeft size={20} /></button>}<h1>{title}</h1></div>
    {of && <div className="stepper" role="img" aria-label={`Step ${step} of ${of}`}>{Array.from({ length: of }, (_, i) => <i key={i} className={i < step! ? 'on' : ''} />)}</div>}<section className={bare ? 'stack' : 'card stack'}>{children}</section></div>;
}
const M = { momo: ['Mobile money', ''], bank: ['Bank account', ''] } as const; type Method = keyof typeof M;
function Result({ t: first, again }: { t: any; again: () => void }) {
  const q = useApi('/transactions/' + first.id), t = q.data ?? first;
  useEffect(() => { if (t.status !== 'pending') return; const i = setInterval(q.reload, 5000); return () => clearInterval(i); }, [t.status, q.reload]);
  if (t.status === 'pending' && t.expectedBy) return <div className="stack slim sent"><div className="sent-top"><span className="bank-sent"><Landmark size={38} /></span><h1>{t.type === 'withdrawal' ? 'Withdrawal' : 'Transfer'} submitted</h1><p>{money(t.amount)} to {t.title} at {t.institution}. It can take up to <b>7 business days</b> to arrive.</p></div>
    <Rows items={[['Expected by', day(t.expectedBy)], ['Status', 'Processing'], ['Fee', t.fee ? money(t.fee) : 'Free'], ['Reference', t.reference]]} /><p className="mute center">We will tell you when the bank confirms it. If it does not by {day(t.expectedBy)}, the money goes back to your wallet.</p>
    <a className="btn primary full" href={`/api/transactions/${t.id}/receipt.pdf`} download><Download size={18} />Download receipt</a><div className="two-btn"><Button kind="ghost" onClick={again}>New payment</Button><Link className="btn ghost" to="/">Home</Link></div></div>;
  return <Flow title={t.status === 'completed' ? 'All done' : t.status === 'failed' ? 'Payment failed' : 'On its way'}>{t.status === 'pending' && <Notice>Waiting for the bank to confirm. We will tell you when it is done.</Notice>}<TxDetails t={t} /><div className="two-btn"><Button kind="ghost" onClick={again}>New payment</Button><Link className="btn primary" to="/">Home</Link></div></Flow>;
}
/** Said instead of any form that would need an outside account. */
export const NoBank = () => <div className="no-bank"><Landmark size={30} /><h2>No bank is connected yet</h2><p>You can still send money to other customers and receive it from them.</p><Link className="btn primary" to="/send">Send money</Link></div>;
/** Mobile money, bank payments and withdrawals: account → amount → review and PIN → result. Paying another customer is in Send.tsx. */
export function Payment({ withdraw, method: fixed = null, leave }: { withdraw?: boolean; method?: Method | null; leave?: () => void }) {
  const { me } = useMe(), opt = useApi('/payment-options'), ov = useApi('/overview'), ben = useApi('/beneficiaries'), a = useAction(), toast = useToast(), refresh = useMe().refresh;
  const [step, setStep] = useState(1), [method, setMethod] = useState<Method | null>(fixed), [account, setAccount] = useState(''), [institution, setInst] = useState(''), [bank, setBank] = useState<Bank | null>(null), [holder, setHolder] = useState(''), [to, setTo] = useState<any>(null);
  const [amt, setAmt] = useState(''), [note, setNote] = useState(''), [quote, setQuote] = useState<any>(null), [pin, setPin] = useState(''), [save, setSave] = useState(false), [label, setLabel] = useState(''), [key, setKey] = useState(newKey), [res, setRes] = useState<any>(null);
  const reset = () => { if (leave) return leave(); setStep(1); setMethod(null); setAccount(''); setInst(''); setBank(null); setHolder(''); setTo(null); setAmt(''); setNote(''); setQuote(null); setPin(''); setSave(false); setLabel(''); setKey(newKey()); setRes(null); ov.reload(); ben.reload(); };
  if (res) return <Result t={res} again={reset} />;
  const noun = withdraw ? 'Withdraw' : 'Send money', kind = withdraw ? 'withdrawal' : 'transfer_' + method;
  const mine = `${me.user.firstName} ${me.user.lastName}`, errs = a.error?.fields ?? {};
  const resolve = (m = method, acc = account, inst = institution, routing = '', recipient = '') => a.run(async () => { setTo({ ...await api('/transfers/resolve', { body: { method: m, account: acc, institution: inst, routing, recipient } }), recipient }); setStep(2); });
  const getQuote = () => { const c = cents(amt); if (c) a.run(async () => { setQuote(await api('/fees/quote', { body: { kind, amount: c } })); setKey(newKey()); setPin(''); setStep(3); }); };
  const pay = (confirmDuplicate = false) => a.run(async () => { const b = { method, account: to.account, institution: to.institution, routing: to.routing ?? '', amount: quote.amount, pin, confirmDuplicate }; setRes(await api(withdraw ? '/withdrawals' : '/transfers', { key, body: withdraw ? b : { ...b, recipient: to.recipient, note, saveAs: save ? label || to.name : '' } })); refresh(); });
  if (opt.data && (fixed ? !opt.data.connected[fixed] : !opt.data.connected.bank && !opt.data.connected.momo)) return <Flow title={noun} back={leave}><NoBank /></Flow>;
  if (notReady(me.user)) return <Flow title={noun}><NeedProfile next={withdraw ? '/withdraw' : '/send'} /></Flow>;
  if (me.user.restrictions.includes(withdraw ? 'withdraw' : 'send')) return <Flow title={noun}><Notice tone="warn">{withdraw ? 'Withdrawals are' : 'Sending is'} turned off on your account. <Link className="link" to="/support">Contact support</Link></Notice></Flow>;
  const limit = withdraw ? me.limits.withdrawTx : me.limits.perTx, daily = withdraw ? me.limits.withdrawDaily : me.limits.daily;
  return <Flow title={fixed ? M[fixed][0] : noun} step={step} of={3} back={step > 1 ? () => { a.setError(null); setStep(step - 1); } : leave}>{!me.user.hasPin && <NeedPin />}<Loaded q={opt}>{o => <>
    {step === 1 && <>{!fixed && <div className="methods">{(Object.keys(M) as Method[]).filter(m => o.connected[m]).map(m => { const [l, s] = M[m], off = !o.methods[withdraw ? 'withdrawal' : 'transfer_' + m]; return <button type="button" key={m} disabled={off} aria-pressed={method === m} onClick={() => { setMethod(m); setInst(o.institutions[m]?.[0] ?? ''); setAccount(''); a.setError(null); }}><b>{l}</b><small>{off ? 'Unavailable' : s}</small></button>; })}</div>}
      {method === 'bank' && <Form onSubmit={() => bank && resolve('bank', account, bank.name, bank.routing, withdraw ? mine : holder.trim())}><BankPick value={bank} onChange={b => { setBank(b); a.setError(null); }} errors={errs} />
        {bank && <><Field label="Account number" error={errs.account}><input inputMode="numeric" autoComplete="off" maxLength={17} value={account} onChange={e => setAccount(e.target.value.replace(/\D/g, ''))} /></Field>{withdraw ? <p className="mute">The account must be in your name, {mine}.</p> : <Field label="Name on the account" error={errs.recipient}><input autoComplete="off" maxLength={80} value={holder} onChange={e => setHolder(e.target.value)} /></Field>}</>}<ErrorNote e={a.error} /><Button type="submit" busy={a.busy} disabled={!bank || account.length < 4 || (!withdraw && holder.trim().length < 2) || (bank.askRouting && bank.routing.length !== 9)}>Continue</Button></Form>}
      {method === 'momo' && <Form onSubmit={() => resolve(method, account, institution || o.institutions[method][0])}>{<Field label="Provider"><select value={institution || o.institutions[method][0]} onChange={e => setInst(e.target.value)}>{o.institutions[method].map((x: string) => <option key={x}>{x}</option>)}</select></Field>}
        <Field label="Mobile number"><input inputMode="numeric" value={account} onChange={e => setAccount(e.target.value)} autoComplete="off" /></Field><ErrorNote e={a.error} /><Button type="submit" busy={a.busy} disabled={account.length < 3}>Check recipient</Button></Form>}
      {ben.data?.rows.filter((b: any) => fixed ? b.method === fixed : b.method !== 'internal').length > 0 && <div><h3>Saved recipients</h3><ul className="saved">{ben.data.rows.filter((b: any) => fixed ? b.method === fixed : b.method !== 'internal').map((b: any) => <li key={b.id}><button type="button" onClick={() => { setMethod(b.method); setAccount(b.account); setInst(b.institution); if (b.method === 'bank') { setBank({ name: b.institution, routing: b.routing }); setHolder(b.account_name); } resolve(b.method, b.account, b.institution, b.routing, b.method === 'bank' ? withdraw ? mine : b.account_name : ''); }}><b>{b.label}</b><small>{b.account} {b.institution}</small></button><button type="button" className="icon-btn" aria-label={'Remove ' + b.label} onClick={async () => { await api('/beneficiaries/' + b.id, { method: 'DELETE' }); ben.reload(); toast('Recipient removed'); }}><Trash2 size={17} /></button></li>)}</ul></div>}</>}
    {step === 2 && <Form onSubmit={getQuote}><div className="who"><i>{to.name[0]}</i><div><b>{to.name}</b><small>{to.account} {to.institution}</small></div></div>
      <Field label="Amount" error={amountError(amt)} hint={ov.data && `${money(ov.data.available)} available. Limit ${money(limit)} each time, ${money(daily)} a day.`}><AmountPad autoFocus value={amt} onChange={setAmt} /></Field>{!withdraw && <Field label="Note (optional)"><input maxLength={140} value={note} onChange={e => setNote(e.target.value)} /></Field>}
      <ErrorNote e={a.error} /><Button type="submit" busy={a.busy} disabled={!cents(amt)}>Review</Button></Form>}
    {step === 3 && <Form onSubmit={() => pay()}><Rows items={[['To', to.name], ...(method === 'bank' ? [['Bank', to.institution], ...(to.routing ? [['Routing number', to.routing]] : []), ['Account number', to.account], ['Arrives', 'Up to 7 business days']] as [string, string][] : [['Account', `${to.account} ${to.institution}`] as [string, string]]), ['Amount', money(quote.amount)], ['Fee', quote.fee ? money(quote.fee) : 'Free'], ['Total', <b className="total">{money(quote.total)}</b>], ...(note ? [['Note', note] as [string, string]] : [])]} />
      {!withdraw && <><Check2 checked={save} onChange={setSave}>Save this recipient</Check2>{save && <Field label="Save as"><input maxLength={60} placeholder={to.name} value={label} onChange={e => setLabel(e.target.value)} /></Field>}</>}
      <Field label="Transaction PIN" hint="4 digits"><PinPad value={pin} onChange={setPin} /></Field><ErrorNote e={a.error} />
      {a.error?.code === 'possible_duplicate' ? <Button busy={a.busy} onClick={() => pay(true)}>Send again anyway</Button> : <Button type="submit" busy={a.busy} disabled={pin.length !== 4 || !me.user.hasPin}>{withdraw ? 'Withdraw' : 'Send'} {money(quote.amount)}</Button>}</Form>}
  </>}</Loaded></Flow>;
}
export const Withdraw = () => <Payment key="w" withdraw />;
export function AddMoney() {
  const { me } = useMe(), [sp, setSp] = useSearchParams(), id = sp.get('resume'), nav = useNavigate(), a = useAction(), opt = useApi('/payment-options'), made = useApi(id ? '/transactions/' + id : null), t = made.data, waiting = t?.status === 'pending';
  const [pick, setMethod] = useState<Method | null>(null), [amt, setAmt] = useState(''), [key, setKey] = useState(newKey);
  useEffect(() => { if (!waiting) return; const i = setInterval(made.reload, 5000); return () => clearInterval(i); }, [waiting, made.reload]);
  if (id && !t) return made.error ? <Flow title="Add money"><ErrorNote e={made.error} /></Flow> : <div className="center-page"><Spinner /></div>;
  if (t) return <Flow title={waiting ? 'Waiting for your bank' : t.status === 'completed' ? 'Money added' : 'Not added'}>{waiting && <Notice>The money is added once your bank confirms it.</Notice>}<TxDetails t={t} /><ErrorNote e={a.error} /><Link className="btn primary full" to="/">Home</Link>{waiting && <Button kind="ghost" busy={a.busy} onClick={() => a.run(async () => { await api(`/deposits/${t.id}/cancel`, { body: {} }); await made.reload(); })}>Cancel</Button>}</Flow>;
  return <Loaded q={opt}>{o => { const ways = (Object.keys(M) as Method[]).filter(m => o.connected[m]), method = pick ?? ways[0];
    if (!ways.length) return <Flow title="Add money"><NoBank /></Flow>;
    if (notReady(me.user)) return <Flow title="Add money"><NeedProfile next="/add" /></Flow>;
    if (me.user.restrictions.includes('deposit')) return <Flow title="Add money"><Notice tone="warn">Adding money is turned off on your account. <Link className="link" to="/support">Contact support</Link></Notice></Flow>;
    return <Flow title="Add money" back={() => nav('/')}><Form onSubmit={() => a.run(async () => { const d = await api('/deposits', { key, body: { method, amount: cents(amt) } }); setSp({ resume: d.id }, { replace: true }); })}>
      <Field label="Amount" error={a.error?.fields.amount ?? amountError(amt)}><AmountPad autoFocus value={amt} onChange={v => { setAmt(v); setKey(newKey()); }} /></Field><Field label="From"><select value={method} onChange={e => { setMethod(e.target.value as Method); setKey(newKey()); }}>{ways.map(m => <option key={m} value={m}>{M[m][0]}</option>)}</select></Field>
      <ErrorNote e={a.error} /><Button type="submit" busy={a.busy} disabled={!cents(amt)}>Continue</Button></Form></Flow>; }}</Loaded>;
}
export function Receive() {
  const { me: { user: u } } = useMe(), toast = useToast(), cfg = useConfig();
  return <Flow title="Receive money"><p>Share your account number with another {cfg.brand} customer. Transfers between customers arrive straight away.</p><div className="acct"><small>Your account number</small><strong>{u.accountNumber}</strong><span>{u.firstName} {u.lastName}</span></div>{!u.discoverable && <Notice>You are hidden from name search. People need this number, your email or your phone.</Notice>}
    <Button onClick={() => navigator.clipboard.writeText(u.accountNumber).then(() => toast('Account number copied'), () => toast('Select the number to copy it'))}><Copy size={18} />Copy account number</Button><Link className="btn ghost" to="/add">Add money instead</Link></Flow>;
}
