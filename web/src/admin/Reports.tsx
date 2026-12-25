import { useState } from 'react';
import { useApi } from '../shared/api.ts';
import { Field, Loaded } from '../shared/ui.tsx';
import { day, money, nice } from '../shared/format.ts';
import { useAdmin } from './App.tsx';
import { Head, Table } from './kit.tsx';
const iso = (d: Date) => d.toISOString().slice(0, 10);
export function Reports() {
  const l = useApi('/admin/reports'), { can } = useAdmin(), [id, setId] = useState('position'), [from, setFrom] = useState(() => iso(new Date(Date.now() - 30 * 864e5))), [to, setTo] = useState(() => iso(new Date())), qs = `from=${from}&to=${to}`, q = useApi(`/admin/reports/${id}?${qs}`);
  return <div className="stack"><Head title="Reports">{can('reports.export') && <><a className="btn ghost" href={`/api/admin/reports/${id}?${qs}&format=csv`} download>Download CSV</a><a className="btn ghost" href={`/api/admin/reports/${id}?${qs}&format=pdf`} download>Download PDF</a></>}</Head>
    <div className="report"><nav aria-label="Reports">{l.data?.rows.map((r: any) => <button key={r.id} aria-pressed={r.id === id} onClick={() => setId(r.id)}>{r.title}</button>)}</nav><section className="stack"><Loaded q={q}>{d => <><div className="between"><div><h2>{d.title}</h2><p className="mute sm">{d.note}</p></div>{d.dated && <div className="row dates"><Field label="From"><input type="date" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} /></Field><Field label="To"><input type="date" value={to} min={from} onChange={e => e.target.value && setTo(e.target.value)} /></Field></div>}</div>
      {d.total && <p className="total-line">Total {d.total.label.toLowerCase()} <b className="num">{money(d.total.value)}</b></p>}<Table rows={d.rows.map((r: any, i: number) => ({ ...r, id: i }))} empty="Nothing in this period" cols={d.cols.map(([k, h, t]: string[]) => ({ h, n: t === 'money', v: (r: any) => r[k] == null ? '' : t === 'money' ? money(r[k]) : t === 'date' ? day(r[k]) : k === 'status' || k === 'type' ? nice(String(r[k])) : r[k] }))} />{d.count > d.rows.length && <p className="mute sm">Showing the first {d.rows.length} of {d.count}. The download has them all.</p>}</>}</Loaded></section></div></div>;
}
