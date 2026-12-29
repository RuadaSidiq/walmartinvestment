import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, Bell, Check, Headset, ShieldCheck, TrendingUp, TriangleAlert, X } from 'lucide-react';
import { api, useAction, useApi } from '../shared/api.ts';
import { Avatar, Button, Empty, ErrorNote, Loaded, Modal, PopCard } from '../shared/ui.tsx';
import { time } from '../shared/format.ts';
import { useMe, useNews } from './App.tsx';
/** The face of whoever is on the other side, or a sign for what happened. */
function Face({ n, size = 46 }: { n: any; size?: number }) {
  if (n.meta.person) return <Avatar name={n.meta.person} photo={n.photo} size={size} />;
  const I = n.meta.dir === 'fail' ? TriangleAlert : n.meta.dir === 'in' ? ArrowDownLeft : n.meta.dir === 'out' ? ArrowUpRight : n.kind === 'support_reply' ? Headset : /^(security|kyc_)/.test(n.kind) ? ShieldCheck : /^(invest|matur|opportunity|payout)/.test(n.kind) ? TrendingUp : Bell;
  return <i className={'n-face ' + (n.meta.dir ?? '')} style={{ width: size, height: size }}><I size={size * .46} /></i>;
}
const Amount = ({ m }: { m: any }) => m.amount ? <b className={'num n-amt ' + m.dir}>{m.dir === 'in' ? '+' : m.dir === 'out' ? '-' : ''}{m.amount}</b> : null;
/** Slides in from the top when something happens while the app is open. */
export function Banner({ n, close }: { n: any; close: () => void }) {
  useEffect(() => { const t = setTimeout(close, 7000); return () => clearTimeout(t); }, []);
  return <div className="banner" role="status"><Link to={n.link ?? '/notifications'} onClick={close}><Face n={n} /><span><b>{n.title}</b><small>{n.meta.note ? `“${n.meta.note}”` : n.body}</small></span></Link><button type="button" className="icon-btn" aria-label="Dismiss" onClick={close}><X size={18} /></button></div>;
}
/** A message from our team. It stays until it is closed, and shows the next time the app opens if they were away. */
export function Popup({ n }: { n: { id: string; title: string; body: string; link: string | null } }) {
  const { refresh } = useMe(), a = useAction(), nav = useNavigate();
  const close = (to?: string) => a.run(async () => { await api(`/notifications/${n.id}/read`, { body: {} }); if (to) nav(to); await refresh(); });
  return <Modal pop title={n.title} onClose={() => close()}><PopCard title={n.title} body={n.body} link={n.link} busy={a.busy} go={() => close(n.link!)} ok={() => close()}><ErrorNote e={a.error} /></PopCard></Modal>;
}
export function Notifications() {
  const q = useApi('/notifications'), { refresh, me } = useMe(); useNews(q.reload);
  const row = (n: any) => <><Face n={n} /><span><b>{n.title}</b>{n.meta.note && <q>{n.meta.note}</q>}<small>{n.body}</small>{n.kind !== 'welcome' && <time dateTime={n.created_at}>{time(n.created_at)}</time>}</span><Amount m={n.meta} /></>;
  return <div className="stack narrow"><div className="between"><h1>Notifications</h1>{me.unread > 0 && <Button small kind="ghost" onClick={async () => { await api('/notifications/read', { body: {} }); await Promise.all([refresh(), q.reload()]); }}><Check size={16} />Mark all read</Button>}</div>
    <Loaded q={q}>{d => d.rows.length ? <ul className="panel notes">{d.rows.map((n: any) => <li key={n.id} className={n.read_at ? '' : 'new'}>{n.link ? <Link to={n.link}>{row(n)}</Link> : <div>{row(n)}</div>}</li>)}</ul> : <Empty title="No notifications" />}</Loaded></div>;
}
