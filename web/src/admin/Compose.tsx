import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, newKey, useAction, useApi } from '../shared/api.ts';
import { Avatar, Button, ErrorNote, Field, Form, Loaded, Modal, PopCard, POP_LINKS, Tabs, useToast } from '../shared/ui.tsx';
import { money, time } from '../shared/format.ts';
import { useAdmin } from './App.tsx';
import { Head, Table } from './kit.tsx';
import { FindCustomer } from './Money.tsx';
type Draft = { title: string; message: string; link: string };
const BLANK: Draft = { title: '', message: '', link: '' };
const LINKS = [['', 'No button'], ...Object.entries(POP_LINKS)];
/** What to do about each reason a payment is refused. Staff can change the words before sending. */
const FIX: Record<string, [string, string]> = {
  insufficient_funds: ['Your wallet did not have enough money for this payment and its fee. Try a smaller amount.', '/send'], profile_incomplete: ['Please finish your profile first. It takes a minute.', '/finish-profile'], awaiting_approval: ['Your account is waiting for our approval. We will tell you as soon as you can start.', ''],
  limit: ['This payment is over your limit. Try a smaller amount, or ask us to raise it.', '/profile#limits'], not_connected: ['Adding and withdrawing money by bank is not open yet. You can send to another customer or to a bank account.', '/send'], wrong_pin: ['The PIN did not match. Try again slowly. If you forgot it, contact support.', '/support'], restricted: ['This is turned off on your account. Contact support and we will look into it.', '/support'],
};
const DOING: Record<string, string> = { send: 'Send money', withdraw: 'Withdraw', add: 'Add money', invest: 'Invest', profile: 'Finish profile' };
export const helpFor = (d: any): Draft => { if (d.doing === 'profile') return { title: 'About your profile', message: d.message, link: '/finish-profile' }; const f = FIX[d.code]; return { title: 'About your payment', message: f?.[0] ?? d.message, link: f?.[1] ?? '' }; };
export function Compose({ to, start = BLANK, done }: { to: 'all' | string; start?: Draft; done: () => void }) {
  const a = useAction(), toast = useToast(), [f, set] = useState(start), [key, setKey] = useState(newKey), e = a.error?.fields ?? {};
  useEffect(() => setKey(newKey()), [f, to]);
  return <div className="compose"><Form onSubmit={() => a.run(async () => { const r = await api('/admin/messages', { key, body: { to, title: f.title, message: f.message, link: f.link || null } }); toast(to === 'all' ? `Sent to ${r.people} ${r.people === 1 ? 'person' : 'people'}` : 'Message sent'); set(BLANK); done(); })}>
    <Field label="Title" error={e.title}><input maxLength={80} value={f.title} onChange={x => set({ ...f, title: x.target.value })} /></Field><Field label="Message" error={e.message}><textarea rows={5} maxLength={1000} value={f.message} onChange={x => set({ ...f, message: x.target.value })} /></Field>
    <Field label="Button that takes them to"><select value={f.link} onChange={x => set({ ...f, link: x.target.value })}>{LINKS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field><ErrorNote e={a.error} /><div><Button type="submit" busy={a.busy} disabled={f.title.trim().length < 3 || f.message.trim().length < 3}>{to === 'all' ? 'Send to everybody' : 'Send message'}</Button></div></Form>
    <div className="phone" aria-label="Preview" role="img"><div inert><PopCard title={f.title.trim() || 'Your title'} body={f.message.trim() || 'Your message shows here as you type.'} link={f.link} /></div></div></div>;
}
export function ComposePage() {
  const q = useApi('/admin/messages'), { can } = useAdmin(), [tab, setTab] = useState('one'), [who, setWho] = useState<{ id: string; name: string } | null>(null), [help, setHelp] = useState<any>(null), sent = () => { q.reload(); setWho(null); setHelp(null); };
  return <div className="stack"><Head title="Send a message" note="It pops up in their app and stays until they tap OK. People who are away see it when they come back." />
    <Loaded q={q}>{d => <><section className="panel"><Tabs value={tab} onChange={setTab} options={[['one', 'One person'], ...(can('settings.manage') ? [['all', `Everybody (${d.everybody})`] as [string, string]] : [])]} /><div className="mt">{tab === 'all' ? <Compose key="all" to="all" done={sent} /> : who ? <div className="stack"><div className="picked"><b>{who.name}</b><button type="button" className="link" onClick={() => setWho(null)}>Change</button></div><Compose key={who.id} to={who.id} done={sent} /></div> : <div className="slim-a"><FindCustomer pick={setWho} /></div>}</div></section>
      <section className="panel"><h2>People who need help</h2><p className="mute sm">Payments and profiles that were refused in the last 7 days, and why.</p><Table rows={d.stuck} empty="Nobody was stopped" cols={[{ h: 'Customer', v: r => <div className="cust"><Avatar name={`${r.first_name} ${r.last_name}`} photo={r.photo} size={36} /><div>{can('customers.view') ? <Link to={'/customers/' + r.user_id}><b>{r.first_name} {r.last_name}</b></Link> : <b>{r.first_name} {r.last_name}</b>}<small>{time(r.created_at)}</small></div></div> }, { h: 'Tried to', v: r => <>{DOING[r.details.doing]}{r.details.amount ? <small>{money(r.details.amount)}</small> : null}</> }, { h: 'What stopped them', v: r => r.details.message }, { h: '', v: r => <><Button small kind={r.helped ? 'ghost' : 'primary'} onClick={() => setHelp(r)}>Help</Button>{r.helped && <small>Message sent</small>}</> }]} /></section>
      <section className="panel"><h2>Sent</h2><Table rows={d.sent} empty="No messages yet" cols={[{ h: 'When', v: r => <>{time(r.created_at)}<small>{r.who}</small></> }, { h: 'To', v: r => <>{r.details.to}{r.details.people > 1 && <small>{r.details.people} people</small>}</> }, { h: 'Message', v: r => <><b>{r.details.title}</b><small className="pre">{r.details.message}</small></> }]} /></section></>}</Loaded>
    {help && <Modal wide title={`Help ${help.first_name} ${help.last_name}`} onClose={() => setHelp(null)}><Compose to={help.user_id} start={helpFor(help.details)} done={sent} /></Modal>}</div>;
}
