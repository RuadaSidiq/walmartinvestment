import { useState } from 'react';
import { Mail, MapPin, MessageCircle, Phone } from 'lucide-react';
import { api, useAction } from '../shared/api.ts';
import { Button, ErrorNote, Field, Form, Notice, useConfig } from '../shared/ui.tsx';
import { useMe } from './App.tsx';
const digits = (s: string) => s.replace(/[^\d+]/g, '');
/** Ways to reach the team, set by administrators. Anything left empty is not shown. */
export function Ways({ s }: { s: any }) {
  const ways = [[s.email, 'mailto:' + s.email, 'Email', Mail], [s.phone, 'tel:' + digits(s.phone), 'Call', Phone], [s.whatsapp, 'https://wa.me/' + digits(s.whatsapp).replace('+', ''), 'WhatsApp', MessageCircle]].filter(w => w[0]) as [string, string, string, typeof Mail][];
  if (!ways.length && !s.address) return null;
  return <ul className="contact">{ways.map(([v, to, l, I]) => <li key={l}><a href={to} {...(to.startsWith('https') ? { target: '_blank', rel: 'noreferrer' } : {})}><i><I size={20} /></i><span><b>{l}</b><small>{v}</small></span></a></li>)}{s.address && <li><div><i><MapPin size={20} /></i><span><b>Visit</b><small>{s.address}</small></span></div></li>}</ul>;
}
const TOPICS = ['A payment', 'My account', 'Investments', 'Something else'];
export function Support() {
  const { me } = useMe(), s = useConfig().support, a = useAction(), [topic, setTopic] = useState(TOPICS[0]), [message, setMessage] = useState(''), [sent, setSent] = useState(false);
  return <div className="stack slim"><h1>Support</h1>
    {sent ? <Notice action={<Button small kind="ghost" onClick={() => { setSent(false); setMessage(''); }}>Send another</Button>}>We have your message. We will answer here and at {me.user.email}.</Notice>
      : <Form className="panel" onSubmit={() => a.run(async () => { await api('/support', { body: { topic, message } }); setSent(true); })}>
        <Field label="What is it about?"><select value={topic} onChange={e => setTopic(e.target.value)}>{TOPICS.map(t => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Your message" error={a.error?.fields.message} hint="Never include your password or PIN."><textarea rows={5} maxLength={2000} value={message} onChange={e => setMessage(e.target.value)} /></Field><ErrorNote e={a.error} />
        <Button type="submit" className="full" busy={a.busy} disabled={message.trim().length < 10}>Send message</Button></Form>}
    <Ways s={s} />{s.hours && <p className="mute sm">Open {s.hours}</p>}</div>;
}
