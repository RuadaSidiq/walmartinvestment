import { Check, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, useAction, useApi } from '../shared/api.ts';
import { Avatar, Button, Empty, ErrorNote, Loaded, Modal, Status } from '../shared/ui.tsx';
import { day, tel, time } from '../shared/format.ts';
import { useAdmin } from './App.tsx';
import { Checks, Decide } from './Customers.tsx';
import { AskInfo } from './Requests.tsx';
import { Head } from './kit.tsx';

type Marks = Record<string, boolean>;
const age = (born: string) => { const b = new Date(born), n = new Date(); return n.getUTCFullYear() - b.getUTCFullYear() - (n.getUTCMonth() * 31 + n.getUTCDate() < b.getUTCMonth() * 31 + b.getUTCDate() ? 1 : 0); };

/** The full number is fetched only when asked for, and hides itself again. */
function Ssn({ id, last4 }: { id: string; last4: string }) {
  const a = useAction(), [full, setFull] = useState('');
  useEffect(() => { if (!full) return; const t = setTimeout(() => setFull(''), 60_000); return () => clearTimeout(t); }, [full]);
  return <><span className="row"><b className="num">{full || '•••-••-' + last4}</b><Button small kind="ghost" busy={a.busy} onClick={() => full ? setFull('') : a.run(async () => setFull((await api(`/admin/customers/${id}/ssn`, { body: {} })).ssn))}>{full ? 'Hide' : 'Show full number'}</Button></span><ErrorNote e={a.error} /></>;
}
/** Everything one person sent, on one page, so staff can check each part and then decide. */
export function Review() {
  const { id } = useParams(), q = useApi(`/admin/customers/${id}`), w = useApi(`/admin/kyc?id=${id}`), { can } = useAdmin(), nav = useNavigate(), [marks, setMarks] = useState<Marks>({}), [ask, setAsk] = useState(false), [pick, setPick] = useState<boolean | null>(null);
  return <Loaded q={q}>{d => <Loaded q={w}>{list => {
    const c = d.customer, name = `${c.first_name} ${c.last_name}`, see = can('customers.sensitive'), k = d.kyc.find((x: any) => x.ssn_last4 || x.files.length) ?? d.kyc[0], last = d.kyc.find((x: any) => x.reviewed_at), done = c.kyc_status === 'approved', checks = list.rows[0]?.checks ?? [];
    const parts = ([
      ['name', 'Full name', name], ['email', 'Email address', <>{c.email}<small>{c.email_verified_at ? 'Confirmed' : 'Not confirmed'}</small></>],
      c.phone && ['phone', 'Phone number', tel(c.phone)],
      c.date_of_birth && ['dateOfBirth', 'Date of birth', <>{day(c.date_of_birth)}<small>{age(c.date_of_birth)} years old</small></>],
      c.address && ['address', 'Home address', <>{[c.address, c.city].filter(Boolean).join(', ')}{c.country && <small>{c.country}</small>}</>],
      k?.ssn_last4 && ['ssn', 'Social Security number', <Ssn id={c.id} last4={k.ssn_last4} />],
      ...(k?.files ?? []).map((f: any) => { const src = `/api/admin/customers/${c.id}/files/${f.id}`; return [f.side, f.side === 'front' ? 'Front of ID' : 'Back of ID', <a className="id-photo" href={src} target="_blank" rel="noreferrer"><img src={src} alt={`${f.side === 'front' ? 'Front' : 'Back'} of ${name}'s ID`} /></a>]; }),
      c.photo && ['photo', 'Profile picture', <Avatar name={name} photo={c.photo} size={120} />],
    ] as (false | null | undefined | '' | [string, string, ReactNode])[]).filter(x => !!x) as [string, string, ReactNode][];
    const shown: Marks = done ? last?.checked ?? {} : marks, wrong = parts.filter(([key]) => marks[key] === false).map(([key, l]) => ({ ssn: l, front: 'photo of the front of your ID', back: 'photo of the back of your ID' })[key] ?? l.toLowerCase()), left = parts.filter(([key]) => marks[key] === undefined).map(x => x[1]);
    return <div className="stack review"><Head title={name} note={`${c.account_number}, joined ${time(c.created_at)}`}><Status s={c.kyc_status === 'none' ? 'pending' : c.kyc_status} />{see && <Button kind="ghost" onClick={() => setAsk(true)}>Request information</Button>}<Link className="btn ghost" to={'/customers/' + c.id}>Open account</Link></Head>
      {checks.length > 0 && <div className="checks-box"><b>Check first</b><Checks list={checks} /></div>}
      {!see && <Empty title="Some details are hidden">Your role does not include seeing identity details.</Empty>}
      <section className="card parts">{parts.map(([key, label, v]) => <div key={key} role="group" aria-label={label}><div className="part"><span className="mute">{label}</span><div>{v}</div></div>
        {done ? shown[key] !== undefined && <span className={shown[key] ? 'mark yes' : 'mark no'}>{shown[key] ? <><Check size={16} />Correct</> : <><X size={16} />Wrong</>}</span>
          : <div className="marks">{([[true, 'Correct', Check], [false, 'Wrong', X]] as const).map(([is, l, Icon]) => <button key={l} type="button" className={'mark ' + (is ? 'yes' : 'no')} aria-pressed={marks[key] === is} onClick={() => setMarks(({ [key]: was, ...m }) => was === is ? m : { ...m, [key]: is })}><Icon size={16} />{l}</button>)}</div>}</div>)}</section>
      {last && <p className="mute sm">{last.status === 'approved' ? 'Approved' : 'Declined'}{last.reviewer ? ` by ${last.reviewer}` : ''}, {time(last.reviewed_at)}{last.reason ? `: ${last.reason}` : ''}</p>}
      {!done && can('kyc.review') && <div className="row decide"><Button onClick={() => setPick(true)}>Approve</Button>{c.kyc_status !== 'rejected' && <Button kind="ghost" onClick={() => setPick(false)}>Decline</Button>}<span className="mute">{parts.length - left.length} of {parts.length} checked</span></div>}
      {ask && <Modal wide title={'Ask ' + name} onClose={() => setAsk(false)}><AskInfo to={c.id} done={() => setAsk(false)} /></Modal>}
      {pick !== null && <Decide p={{ id: c.id, name, approve: pick, empty: c.kyc_status === 'none', checked: marks, start: wrong.length ? `Please correct: ${wrong.join(', ')}` : '', checks: [...(wrong.length ? [{ text: 'Marked wrong: ' + parts.filter(([key]) => marks[key] === false).map(x => x[1]).join(', ') }] : []), ...(left.length ? [{ text: 'Not checked yet: ' + left.join(', ') }] : []), ...checks] }} close={() => setPick(null)} done={() => nav('/kyc')} />}</div>;
  }}</Loaded>}</Loaded>;
}
