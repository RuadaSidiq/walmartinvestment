import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Download } from 'lucide-react';
import { useApi } from '../shared/api.ts';
import { Avatar, Button, Empty, Field, Loaded, Pager, Rows, Status, Tabs, useDebounced } from '../shared/ui.tsx';
import { money, time, TX } from '../shared/format.ts';
import { BankLogo } from '../shared/BankLogo.tsx';
import { TxRow } from './Home.tsx';
import { useNews } from './App.tsx';
export function Activity() {
  const [type, setType] = useState(''), [status, setStatus] = useState(''), [q, setQ] = useState(''), [from, setFrom] = useState(''), [to, setTo] = useState(''), [page, setPage] = useState(1), dq = useDebounced(q), [more, setMore] = useState(false), on = [status, from, to].filter(Boolean).length;
  useEffect(() => setPage(1), [type, status, dq, from, to]);
  const r = useApi(`/transactions?${new URLSearchParams({ type, status, q: dq, from, to, page: String(page) })}`);
  useNews(r.reload);
  return <div className="stack narrow"><h1>Activity</h1><Tabs value={type} onChange={setType} options={[['', 'All'], ['deposit', 'Deposits'], ['withdrawal', 'Withdrawals'], ['transfer', 'Transfers'], ['investment', 'Investments']]} />
    <div className={'filters fold' + (more ? ' open' : '')}><Field label="Search"><input type="search" placeholder="Name or reference" value={q} onChange={e => setQ(e.target.value)} /></Field><Button kind="ghost" className="more" aria-expanded={more} onClick={() => setMore(!more)}>Filters{on ? ` (${on})` : ''}</Button><Field label="Status"><select value={status} onChange={e => setStatus(e.target.value)}><option value="">Any status</option><option value="completed">Completed</option><option value="pending">Pending</option><option value="failed">Failed</option></select></Field>
      <Field label="From"><input type="date" value={from} onChange={e => setFrom(e.target.value)} /></Field><Field label="To"><input type="date" value={to} onChange={e => setTo(e.target.value)} /></Field></div>
    <section className="card"><Loaded q={r}>{d => d.rows.length ? <><div className="tx-list">{d.rows.map((t: any) => <TxRow key={t.id} t={t} />)}</div><Pager page={d.page} pages={d.pages} go={setPage} /></> : <Empty title="Nothing here">No transactions match these filters.</Empty>}</Loaded></section></div>;
}
export function TxDetails({ t }: { t: any }) {
  return <><div className="tx-head">{t.person ? <Avatar name={t.title} photo={t.person.photo} size={64} /> : t.toBank && <BankLogo name={t.institution} size={64} />}<Status s={t.status} /><strong className="num">{t.direction === 'in' ? '+' : '-'}{money(t.amount)}</strong><span className="mute">{t.title || TX[t.type]}</span></div>
    {t.failureReason && <p className="notice bad">{t.failureReason}{t.direction === 'out' && '. The money and fee are back in your wallet.'}</p>}
    <Rows items={[['Type', TX[t.type]], ...(t.account ? [['Recipient account', t.account] as [string, string]] : []), ...(t.institution ? [[t.type === 'transfer_bank' || t.toBank ? 'Bank' : 'Provider', t.institution] as [string, string]] : []), ...(t.routing ? [['Routing number', t.routing] as [string, string]] : []), ...(t.toBank && t.status === 'pending' ? [['Arrives', 'Up to 7 business days'] as [string, string]] : []), ['Fee', money(t.fee)], ...(t.note ? [['Note', t.note] as [string, string]] : []), ['Date', time(t.createdAt)], ['Reference', t.reference], ...(t.confirmation ? [['Bank confirmation', t.confirmation] as [string, string]] : [])]} />
    <a className="btn ghost full" href={`/api/transactions/${t.id}/receipt.pdf`} download><Download size={18} />Download receipt</a></>;
}
export function ActivityDetail() {
  const { id } = useParams(), q = useApi('/transactions/' + id), pending = q.data?.status === 'pending' && q.data.type !== 'deposit';
  useEffect(() => { if (!pending) return; const t = setInterval(q.reload, 2500); return () => clearInterval(t); }, [pending, q.reload]);
  return <div className="stack slim"><Link className="link" to="/activity">All activity</Link><section className="card stack"><Loaded q={q}>{t => <><TxDetails t={t} />{t.status === 'pending' && t.type === 'deposit' && <Link className="btn primary full" to={'/add?resume=' + t.id}>Finish this deposit</Link>}{t.person && <Link className="btn primary full" to={'/send?to=' + t.person.id}>{t.direction === 'in' ? 'Send money back' : 'Send again'}</Link>}</>}</Loaded></section></div>;
}
