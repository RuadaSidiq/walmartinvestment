import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Copy, Trash2 } from 'lucide-react';
import { api, newKey, useAction, useApi } from '../shared/api.ts';
import { amountError, Button, Check2, ErrorNote, Field, Form, Loaded, MoneyInput, Notice, PinInput, Rows, Spinner, useConfig, useToast } from '../shared/ui.tsx';
import { cents, money } from '../shared/format.ts';
import { TxDetails } from './Activity.tsx';
import { useMe } from './App.tsx';
import { NeedProfile, needsProfile } from './Finish.tsx';
export const NeedPin = () => <Notice tone="warn" action={<Link className="btn small ghost" to="/profile#security">Create PIN</Link>}>You need a transaction PIN before you can authorise payments.</Notice>;
export function Flow({ title, step, of, back, children }: { title: string; step?: number; of?: number; back?: () => void; children: ReactNode }) {
  return <div className="stack slim"><div className="flow-head">{back && <button className="icon-btn" aria-label="Back" onClick={back}><ArrowLeft size={20} /></button>}<h1>{title}</h1></div>
    {of && <div className="stepper" role="img" aria-label={`Step ${step} of ${of}`}>{Array.from({ length: of }, (_, i) => <i key={i} className={i < step! ? 'on' : ''} />)}</div>}<section className="card stack">{children}</section></div>;
}
const M = { internal: ['Another customer', 'Arrives straight away'], momo: ['Mobile money', 'Sandbox provider'], bank: ['Bank account', 'Sandbox provider'] } as const; type Method = keyof typeof M;
function Result({ t: first, again }: { t: any; again: () => void }) {
  const q = useApi('/transactions/' + first.id), t = q.data ?? first;
  useEffect(() => { if (t.status !== 'pending') return; const i = setInterval(q.reload, 2000); return () => clearInterval(i); }, [t.status, q.reload]);
  return <Flow title={t.status === 'completed' ? 'All done' : t.status === 'failed' ? 'Payment failed' : 'On its way'}>{t.status === 'pending' && <Notice>The sandbox provider is processing this. It usually takes a few seconds.</Notice>}<TxDetails t={t} /><div className="two-btn"><Button kind="ghost" onClick={again}>New payment</Button><Link className="btn primary" to="/">Home</Link></div></Flow>;
}
/** Shared by transfers and withdrawals: recipient → amount → review and PIN → result. */
function Payment({ withdraw }: { withdraw?: boolean }) {
  const { me } = useMe(), opt = useApi('/payment-options'), ov = useApi('/overview'), ben = useApi('/beneficiaries'), a = useAction(), toast = useToast();
  const [step, setStep] = useState(1), [method, setMethod] = useState<Method | null>(null), [account, setAccount] = useState(''), [institution, setInst] = useState(''), [to, setTo] = useState<any>(null);
  const [amt, setAmt] = useState(''), [note, setNote] = useState(''), [quote, setQuote] = useState<any>(null), [pin, setPin] = useState(''), [save, setSave] = useState(false), [label, setLabel] = useState(''), [key, setKey] = useState(newKey), [res, setRes] = useState<any>(null);
  const reset = () => { setStep(1); setMethod(null); setAccount(''); setInst(''); setTo(null); setAmt(''); setNote(''); setQuote(null); setPin(''); setSave(false); setLabel(''); setKey(newKey()); setRes(null); ov.reload(); ben.reload(); };
  if (res) return <Result t={res} again={reset} />;
  const noun = withdraw ? 'Withdraw' : 'Send money', kind = withdraw ? 'withdrawal' : 'transfer_' + method;
  const resolve = (m = method, acc = account, inst = institution) => a.run(async () => { setTo(await api('/transfers/resolve', { body: { method: m, account: acc, institution: inst } })); setStep(2); });
  const getQuote = () => { const c = cents(amt); if (c) a.run(async () => { setQuote(await api('/fees/quote', { body: { kind, amount: c } })); setKey(newKey()); setPin(''); setStep(3); }); };
  const pay = (confirmDuplicate = false) => a.run(async () => { const b = { method, account: to.account, institution: to.institution, amount: quote.amount, pin, confirmDuplicate }; setRes(await api(withdraw ? '/withdrawals' : '/transfers', { key, body: withdraw ? b : { ...b, note, saveAs: save ? label || to.name : '' } })); });
  if (needsProfile(me.user)) return <Flow title={noun}><NeedProfile next={withdraw ? '/withdraw' : '/send'} /></Flow>;
  if (withdraw && me.user.kycStatus !== 'approved') return <Flow title="Withdraw"><Notice tone="warn" action={<Link className="btn small ghost" to="/profile#identity">View status</Link>}>Withdrawals open once your profile is approved.</Notice></Flow>;
  return <Flow title={noun} step={step} of={3} back={step > 1 ? () => { a.setError(null); setStep(step - 1); } : undefined}>{!me.user.hasPin && <NeedPin />}<Loaded q={opt}>{o => <>
    {step === 1 && <><div className="methods">{(Object.keys(M) as Method[]).filter(m => !(withdraw && m === 'internal')).map(m => { const [l, s] = M[m], off = !o.methods[withdraw ? 'withdrawal' : 'transfer_' + m]; return <button type="button" key={m} disabled={off} aria-pressed={method === m} onClick={() => { setMethod(m); setInst(o.institutions[m]?.[0] ?? ''); setAccount(''); a.setError(null); }}><b>{l}</b><small>{off ? 'Unavailable' : s}</small></button>; })}</div>
      {method && <Form onSubmit={() => resolve()}>{method !== 'internal' && <Field label={method === 'bank' ? 'Bank' : 'Provider'}><select value={institution} onChange={e => setInst(e.target.value)}>{o.institutions[method].map((x: string) => <option key={x}>{x}</option>)}</select></Field>}
        <Field label={method === 'internal' ? 'Account number, email or phone' : method === 'momo' ? 'Mobile number' : 'Account number'} hint={method === 'internal' ? 'For example CF7K2M9QXA' : 'Made-up numbers work. Ending in 0000 simulates a failure, 9999 simulates not found.'}><input value={account} onChange={e => setAccount(e.target.value)} autoComplete="off" /></Field><ErrorNote e={a.error} /><Button type="submit" busy={a.busy} disabled={account.length < 3}>Check recipient</Button></Form>}
      {ben.data?.rows.filter((b: any) => !withdraw || b.method !== 'internal').length > 0 && <div><h3>Saved recipients</h3><ul className="saved">{ben.data.rows.filter((b: any) => !withdraw || b.method !== 'internal').map((b: any) => <li key={b.id}><button type="button" onClick={() => { setMethod(b.method); setAccount(b.account); setInst(b.institution); resolve(b.method, b.account, b.institution); }}><b>{b.label}</b><small>{b.account} {b.institution}</small></button><button type="button" className="icon-btn" aria-label={'Remove ' + b.label} onClick={async () => { await api('/beneficiaries/' + b.id, { method: 'DELETE' }); ben.reload(); toast('Recipient removed'); }}><Trash2 size={17} /></button></li>)}</ul></div>}</>}
    {step === 2 && <Form onSubmit={getQuote}><div className="who"><i>{to.name[0]}</i><div><b>{to.name}</b><small>{to.account} {to.institution}</small></div></div>
      <Field label="Amount" error={amountError(amt)} hint={ov.data && `${money(ov.data.available)} available. Limit ${money(me.limits.perTx)} per payment, ${money(me.limits.daily)} a day.`}><MoneyInput big autoFocus value={amt} onChange={setAmt} /></Field>{!withdraw && <Field label="Note (optional)"><input maxLength={140} value={note} onChange={e => setNote(e.target.value)} /></Field>}
      <ErrorNote e={a.error} /><Button type="submit" busy={a.busy} disabled={!cents(amt)}>Review</Button></Form>}
    {step === 3 && <Form onSubmit={() => pay()}><Rows items={[['To', to.name], ['Account', `${to.account} ${to.institution}`], ['Amount', money(quote.amount)], ['Fee', quote.fee ? money(quote.fee) : 'Free'], ['Total', <b className="total">{money(quote.total)}</b>], ...(note ? [['Note', note] as [string, string]] : [])]} />
      {!withdraw && <><Check2 checked={save} onChange={setSave}>Save this recipient</Check2>{save && <Field label="Save as"><input maxLength={60} placeholder={to.name} value={label} onChange={e => setLabel(e.target.value)} /></Field>}</>}
      <Field label="Transaction PIN" hint="4 digits"><PinInput value={pin} onChange={setPin} /></Field><ErrorNote e={a.error} />
      {a.error?.code === 'possible_duplicate' ? <Button busy={a.busy} onClick={() => pay(true)}>Send again anyway</Button> : <Button type="submit" busy={a.busy} disabled={pin.length !== 4 || !me.user.hasPin}>{withdraw ? 'Withdraw' : 'Send'} {money(quote.amount)}</Button>}</Form>}
  </>}</Loaded></Flow>;
}
export const Send = () => <Payment key="s" />;
export const Withdraw = () => <Payment key="w" withdraw />;
export function AddMoney() {
  const { me } = useMe(), [sp] = useSearchParams(), nav = useNavigate(), a = useAction(), resume = useApi(sp.get('resume') ? '/transactions/' + sp.get('resume') : null);
  const [method, setMethod] = useState('momo'), [amt, setAmt] = useState(''), [key, setKey] = useState(newKey), [made, setMade] = useState<any>(null), t = made ?? resume.data;
  if (resume.loading && !t) return <div className="center-page"><Spinner /></div>;
  if (t && t.status !== 'pending') return <Flow title={t.status === 'completed' ? 'Money added' : 'Deposit failed'}><TxDetails t={t} /><Link className="btn primary full" to="/">Home</Link></Flow>;
  const finish = (outcome: string) => a.run(async () => setMade(await api(`/deposits/${t.id}/sandbox`, { body: { outcome } })));
  if (t) return <Flow title="Sandbox checkout" step={2} of={2}><Notice>This page stands in for a payment provider. No card or account is charged.</Notice><Rows items={[['Amount', money(t.amount)], ['Reference', t.reference]]} /><ErrorNote e={a.error} /><Button busy={a.busy} onClick={() => finish('success')}>Simulate successful payment</Button><Button kind="ghost" disabled={a.busy} onClick={() => finish('failed')}>Simulate failed payment</Button></Flow>;
  if (needsProfile(me.user)) return <Flow title="Add money"><NeedProfile next="/add" /></Flow>;
  return <Flow title="Add money" step={1} of={2} back={() => nav('/')}><Form onSubmit={() => a.run(async () => setMade(await api('/deposits', { key, body: { method, amount: cents(amt) } })))}>
    <Field label="Amount" error={a.error?.fields.amount ?? amountError(amt)}><MoneyInput big autoFocus value={amt} onChange={v => { setAmt(v); setKey(newKey()); }} /></Field><Field label="Pay with"><select value={method} onChange={e => { setMethod(e.target.value); setKey(newKey()); }}><option value="momo">Mobile money (sandbox)</option><option value="bank">Bank (sandbox)</option></select></Field>
    <ErrorNote e={a.error} /><Button type="submit" busy={a.busy} disabled={!cents(amt)}>Continue</Button></Form></Flow>;
}
export function Receive() {
  const { me: { user: u } } = useMe(), toast = useToast(), cfg = useConfig();
  return <Flow title="Receive money"><p>Share your account number with another {cfg.brand} customer. Transfers between customers arrive straight away.</p><div className="acct"><small>Your account number</small><strong>{u.accountNumber}</strong><span>{u.firstName} {u.lastName}</span></div>
    <Button onClick={() => navigator.clipboard.writeText(u.accountNumber).then(() => toast('Account number copied'), () => toast('Select the number to copy it'))}><Copy size={18} />Copy account number</Button><Link className="btn ghost" to="/add">Add demo money instead</Link></Flow>;
}
