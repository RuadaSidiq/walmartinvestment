import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, useAction } from '../shared/api.ts';
import { BankLogo } from '../shared/BankLogo.tsx';
import { Button, Copyable, ErrorNote, Field, Form, Modal, Notice, Rows, Status, useToast } from '../shared/ui.tsx';
import { day, money, time } from '../shared/format.ts';
import { useAdmin } from './App.tsx';
import { Ask, Head, List } from './kit.tsx';
/** Transfers to other banks. A person pays each one from the company's own bank account, then records the bank's confirmation. */
export function BankTransfers() {
  const { can } = useAdmin(), pay = can('treasury.send'), [bump, setBump] = useState(0), [open, setOpen] = useState<any>(null), [back, setBack] = useState<any>(null), a = useAction(), toast = useToast(), again = () => setBump(b => b + 1);
  const start = (t: any) => a.run(async () => { setOpen(await api(`/admin/bank-transfers/${t.id}/start`, { body: {} })); again(); });
  return <div className="stack"><Head title="Bank transfers" note="Pay each one from your company bank account, then enter the confirmation number your bank gives you. The app does not send this money by itself." /><ErrorNote e={a.error} />
    <List path="/admin/bank-transfers" bump={bump} empty="No transfers here" filters={[{ key: 'status', label: 'Show', any: 'To pay', options: [['completed', 'Paid'], ['failed', 'Returned']] }]} cols={[
      { h: 'To', v: t => <div className="cust"><BankLogo name={t.bank} size={36} /><div><b>{t.recipient}</b><small>{t.bank}</small></div></div> },
      { h: 'From', v: t => <><Link to={'/customers/' + t.user_id}>{t.customer}</Link><small>{time(t.created_at)}</small></> }, { h: 'Amount', n: true, v: t => <b>{money(t.amount)}</b> },
      { h: 'Status', v: t => t.status !== 'pending' ? <><Status s={t.status} />{(t.confirmation || t.failure_reason) && <small>{t.confirmation ?? t.failure_reason}</small>}</> : t.paying ? <>Being paid<small>{t.paying}</small></> : <>Not started<small>Goes back if not started by {day(t.due)}</small></> },
      { h: '', v: t => t.status === 'pending' && pay && <div className="row nowrap"><Button small busy={a.busy} onClick={() => start(t)}>{t.paying ? 'Open' : 'Pay this'}</Button><Button small kind="ghost" onClick={() => setBack(t)}>Send back</Button></div> }]} />
    {open && <Paid t={open} close={() => setOpen(null)} done={() => { toast('Marked as paid'); again(); }} />}
    {back && <Ask title={`Send ${money(back.amount)} back`} action="Send back" danger reason="Reason shown to the customer" close={() => setBack(null)} run={async reason => { await api(`/admin/bank-transfers/${back.id}/return`, { body: { reason } }); toast('The money is back in their wallet'); again(); }}><p>Only do this if your bank has not sent it. {back.customer} gets the amount and the fee back.</p></Ask>}</div>;
}
function Paid({ t, close, done }: { t: any; close: () => void; done: () => void }) {
  const a = useAction(), [no, setNo] = useState('');
  return <Modal title={`Pay ${money(t.amount)} to ${t.recipient}`} onClose={close}><Form onSubmit={() => a.run(async () => { await api(`/admin/bank-transfers/${t.id}/paid`, { body: { confirmation: no } }); done(); close(); })}>
    <Rows items={[['Amount', <Copyable text={(t.amount / 100).toFixed(2)}>{money(t.amount)}</Copyable>], ['Name', <Copyable text={t.recipient} />], ['Bank', t.bank], ['Routing number', t.routing ? <Copyable text={t.routing} /> : 'Not given. Ask the customer or the bank'], ['Account number', <Copyable text={t.account} />], ['Reference', <Copyable text={t.reference} />]]} />
    <Notice>Send this from your bank first. The customer is told it was paid as soon as you save.</Notice>
    <Field label="Confirmation number from your bank" error={a.error?.fields.confirmation}><input autoComplete="off" maxLength={60} value={no} onChange={e => setNo(e.target.value)} /></Field><ErrorNote e={a.error} />
    <div className="row"><Button type="submit" busy={a.busy} disabled={no.trim().length < 4}>Mark as paid</Button><Button kind="ghost" onClick={close}>Finish later</Button></div></Form></Modal>;
}
