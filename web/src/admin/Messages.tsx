import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, useAction } from '../shared/api.ts';
import { Avatar, Button, ErrorNote, Field, Form, Modal, useToast } from '../shared/ui.tsx';
import { time } from '../shared/format.ts';
import { Head, List } from './kit.tsx';
/** What customers wrote from the Support page. */
export function Messages() {
  const [m, setM] = useState<any>(null), [text, setText] = useState(''), [bump, setBump] = useState(0), a = useAction(), toast = useToast(), name = m && `${m.first_name} ${m.last_name}`;
  const save = (message: string) => a.run(async () => { await api(`/admin/support/${m.id}/answer`, { body: { message } }); toast(message ? 'Answer sent to ' + name : 'Marked as done'); setM(null); setBump(b => b + 1); });
  return <div className="stack"><Head title="Support messages" note="Your answer reaches the customer in the app, and by email once they have confirmed their address." />
    <List path="/admin/support" bump={bump} empty="No messages" filters={[{ key: 'status', label: 'Show', any: 'Waiting', options: [['done', 'Done']] }]} cols={[{ h: 'Customer', v: r => <div className="cust"><Avatar name={`${r.first_name} ${r.last_name}`} photo={r.photo} size={36} /><div><Link to={'/customers/' + r.user_id}><b>{r.first_name} {r.last_name}</b></Link><small>{r.email}</small></div></div> }, { h: 'Message', v: r => <><b>{r.topic}</b><small className="pre">{r.body}</small></> }, { h: 'Sent', v: r => time(r.created_at) }, { h: 'Answer', v: r => r.status === 'open' ? <Button small onClick={() => { a.setError(null); setText(''); setM(r); }}>Answer</Button> : <>{r.reply ?? 'Closed without an answer'}<small>{r.handler}</small></> }]} />
    {m && <Modal title={'Answer ' + name} onClose={() => setM(null)}><Form onSubmit={() => save(text)}><blockquote className="pre">{m.body}</blockquote><Field label="Your answer"><textarea rows={5} maxLength={2000} value={text} onChange={e => setText(e.target.value)} /></Field><ErrorNote e={a.error} /><div className="row"><Button type="submit" busy={a.busy} disabled={!text.trim()}>Send answer</Button><Button kind="ghost" disabled={a.busy} onClick={() => save('')}>Done without answering</Button></div></Form></Modal>}</div>;
}
