import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, useAction, useApi } from '../shared/api.ts';
import { Avatar, Button, ErrorNote, Field, Form, Loaded, Modal, PopCard, Status, useToast } from '../shared/ui.tsx';
import { time } from '../shared/format.ts';
import { useAdmin } from './App.tsx';
import { Act, Head, List } from './kit.tsx';
import { FindCustomer } from './Money.tsx';
const LABEL: Record<string, [string, string]> = { open: ['pending', 'Waiting for them'], answered: ['sent', 'Answered'], done: ['approved', 'Done'], cancelled: ['cancelled', 'Cancelled'] };
const State = ({ s }: { s: string }) => <Status s={LABEL[s]![0]} label={LABEL[s]![1]} />;
/** Staff write what they need and why. The customer gets a pop-up and an email, and answers in the app. */
export function AskInfo({ to, start, replaces, done }: { to: string; start?: { title: string; reason: string }; replaces?: string; done: () => void }) {
  const a = useAction(), toast = useToast(), { refresh } = useAdmin(), [f, set] = useState(start ?? { title: '', reason: '' }), e = a.error?.fields ?? {};
  return <div className="compose"><Form onSubmit={() => a.run(async () => { await api(`/admin/customers/${to}/requests`, { body: { ...f, replaces } }); toast('Request sent'); await refresh(); done(); })}>
    <Field label="What you need" error={e.title}><input maxLength={80} placeholder="Proof of address" value={f.title} onChange={x => set({ ...f, title: x.target.value })} /></Field><Field label="Reason" error={e.reason}><textarea rows={5} maxLength={1000} placeholder="Why you need it, and what they should send" value={f.reason} onChange={x => set({ ...f, reason: x.target.value })} /></Field>
    <ErrorNote e={a.error} /><div><Button type="submit" busy={a.busy} disabled={f.title.trim().length < 3 || f.reason.trim().length < 5}>Send request</Button></div></Form>
    <div className="phone" aria-label="Preview" role="img"><div inert><PopCard title={f.title.trim() || 'What you need'} body={f.reason.trim() || 'Your reason shows here as you type.'} link="/requests/new" /></div></div></div>;
}
const Person = ({ r }: { r: any }) => <div className="cust"><Avatar name={r.name} photo={r.photo} size={36} /><div><b>{r.name}</b><small>{r.account_number}</small></div></div>;
export function Requests() {
  const [ask, setAsk] = useState(false), [who, setWho] = useState<{ id: string; name: string } | null>(null), [bump, setBump] = useState(0), close = () => { setAsk(false); setWho(null); };
  return <div className="stack"><Head title="Request information"><Button onClick={() => setAsk(true)}>New request</Button></Head>
    <List path="/admin/requests" bump={bump} empty="No requests" to={r => '/requests/' + r.id} filters={[{ key: 'status', label: 'Show', options: [['answered', 'Answered'], ['open', 'Waiting for them'], ['done', 'Done'], ['cancelled', 'Cancelled']] }]}
      cols={[{ h: 'Customer', v: r => <Person r={r} /> }, { h: 'Request', v: r => <Link to={'/requests/' + r.id}><b>{r.title}</b></Link> }, { h: 'Sent', v: r => <>{time(r.created_at)}<small>{r.who}</small></> }, { h: 'Answered', v: r => r.answered_at ? time(r.answered_at) : '' }, { h: 'Status', v: r => <State s={r.status} /> }]} />
    {ask && <Modal wide title={who ? `Ask ${who.name}` : 'Who do you need it from?'} onClose={close}>{who ? <AskInfo to={who.id} done={() => { close(); setBump(b => b + 1); }} /> : <FindCustomer pick={setWho} />}</Modal>}</div>;
}
export function RequestPage() {
  const { id } = useParams(), q = useApi('/admin/requests/' + id), nav = useNavigate(), { refresh } = useAdmin(), [again, setAgain] = useState(false), src = `/api/admin/requests/${id}/file`;
  const back = async () => { await refresh(); nav('/requests'); };
  return <Loaded q={q}>{r => <div className="stack review"><Head title={r.title} note={`Sent ${time(r.created_at)} by ${r.who}`}><State s={r.status} /></Head>
    <Link className="plain-link" to={'/customers/' + r.user_id}><Person r={r} /></Link>
    <section className="card parts"><div><div className="part"><span className="mute">Reason</span><p className="pre">{r.reason}</p></div></div>
      {r.answer && <div role="group" aria-label="Answer"><div className="part"><span className="mute">Answer</span><div className="pre">{r.answer}</div></div></div>}
      {r.file_kind && <div role="group" aria-label="File"><div className="part"><span className="mute">File</span>{r.file_kind === 'jpg' ? <a className="id-photo" href={src} target="_blank" rel="noreferrer"><img src={src} alt={`Sent by ${r.name}`} /></a> : <div><a className="btn small ghost" href={src}>Download PDF</a></div>}</div></div>}</section>
    {r.answered_at && <p className="mute sm">Answered {time(r.answered_at)}</p>}
    {r.status === 'open' && <div className="row"><Act path={`/requests/${id}/close`} body={{ status: 'cancelled' }} ok="Request cancelled" done={back}>Cancel request</Act></div>}
    {r.status === 'answered' && <div className="row"><Act kind="primary" path={`/requests/${id}/close`} body={{ status: 'done' }} ok="Marked as done" done={back}>Mark as done</Act><Button small kind="ghost" onClick={() => setAgain(true)}>Ask again</Button></div>}
    {again && <Modal wide title={`Ask ${r.name} again`} onClose={() => setAgain(false)}><AskInfo to={r.user_id} start={{ title: r.title, reason: '' }} replaces={id} done={() => nav('/requests')} /></Modal>}</div>}</Loaded>;
}
