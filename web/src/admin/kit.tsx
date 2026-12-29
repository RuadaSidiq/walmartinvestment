import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, useAction, useApi } from '../shared/api.ts';
import { Button, Empty, ErrorNote, Field, Form, Loaded, Modal, Pager, useDebounced, useToast } from '../shared/ui.tsx';
export type Column<T = any> = { h: string; n?: boolean; v: (r: T) => ReactNode };
export function Table({ cols, rows, to, empty = 'Nothing here' }: { cols: Column[]; rows: any[]; to?: (r: any) => string | null; empty?: string }) {
  const nav = useNavigate();
  if (!rows.length) return <Empty title={empty} />;
  return <div className="table-wrap"><table><thead><tr>{cols.map((c, i) => <th key={i} className={c.n ? 'n' : ''}>{c.h}</th>)}</tr></thead><tbody>{rows.map((r, i) => { const t = to?.(r); return <tr key={r.id ?? i} className={t ? 'click' : ''} tabIndex={t ? 0 : undefined} onKeyDown={t ? e => { if (e.key === 'Enter' && e.target === e.currentTarget) nav(t); } : undefined} onClick={t ? e => { if (!(e.target as HTMLElement).closest('a,button') && !getSelection()?.toString()) nav(t); } : undefined}>{cols.map((c, j) => <td key={j} className={c.n ? 'n' : ''}>{c.v(r)}</td>)}</tr>; })}</tbody></table></div>;
}
type Filter = { key: string; label: string; type?: 'search' | 'date'; any?: string; options?: [string, string][] };
/** Filterable, paged list backed by one endpoint. */
export function List({ path, filters = [], cols, to, empty, bump = 0 }: { path: string; filters?: Filter[]; cols: Column[] | ((reload: () => void) => Column[]); to?: (r: any) => string | null; empty?: string; bump?: number }) {
  const [f, set] = useState<Record<string, string>>({}), [page, setPage] = useState(1), d = useDebounced(JSON.stringify(f), 250);
  useEffect(() => setPage(1), [d]);
  const q = useApi(`${path}${path.includes('?') ? '&' : '?'}${new URLSearchParams({ ...JSON.parse(d), page: String(page) })}`);
  useEffect(() => { if (bump) q.reload(); }, [bump]);
  return <>{filters.length > 0 && <div className="a-filters">{filters.map(x => <Field key={x.key} label={x.label}>{x.options ? <select value={f[x.key] ?? ''} onChange={e => set({ ...f, [x.key]: e.target.value })}><option value="">{x.any ?? 'All'}</option>{x.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select> : <input type={x.type ?? 'search'} value={f[x.key] ?? ''} onChange={e => set({ ...f, [x.key]: e.target.value })} />}</Field>)}</div>}
    <Loaded q={q}>{r => <><Table cols={typeof cols === 'function' ? cols(q.reload) : cols} rows={r.rows} to={to} empty={empty} />{r.total > 0 && <p className="mute sm">{r.total} {r.total === 1 ? 'record' : 'records'}</p>}<Pager page={r.page} pages={r.pages} go={setPage} /></>}</Loaded></>;
}
/** Confirmation with an optional or required reason. */
export function Ask({ title, children, action, danger, reason, start = '', close, run }: { title: string; children?: ReactNode; action: string; danger?: boolean; reason?: string; start?: string; close: () => void; run: (reason: string) => Promise<unknown> }) {
  const a = useAction(), [r, setR] = useState(start);
  return <Modal title={title} onClose={close}><Form onSubmit={() => a.run(async () => { await run(r); close(); })}>{children}{reason && <Field label={reason} hint="At least 5 characters. Kept in the audit log."><textarea value={r} onChange={e => setR(e.target.value)} /></Field>}<ErrorNote e={a.error} /><div className="row"><Button type="submit" kind={danger ? 'danger' : 'primary'} busy={a.busy} disabled={!!reason && r.trim().length < 5}>{action}</Button><Button kind="ghost" onClick={close}>Cancel</Button></div></Form></Modal>;
}
/** One-click POST with toast; errors show as a toast too. */
export function Act({ path, body = {}, done, ok, children, kind = 'ghost' }: { path: string; body?: unknown; done: () => void; ok: string | ((r: any) => string); children: ReactNode; kind?: 'ghost' | 'primary' }) {
  const a = useAction(), toast = useToast();
  useEffect(() => { if (a.error) toast(a.error.message); }, [a.error]);
  return <Button small kind={kind} busy={a.busy} onClick={() => a.run(async () => { const r = await api('/admin' + path, { body }); toast(typeof ok === 'string' ? ok : ok(r)); done(); })}>{children}</Button>;
}
export const Head = ({ title, note, children }: { title: ReactNode; note?: ReactNode; children?: ReactNode }) => <header className="a-head"><div><h1>{title}</h1>{note && <p>{note}</p>}</div>{children && <div className="row">{children}</div>}</header>;
export const Facts = ({ items }: { items: [string, ReactNode, string?][] }) => <dl className="facts">{items.map(([k, v, sub]) => <div key={k}><dt>{k}</dt><dd className="num">{v}</dd>{sub && <small>{sub}</small>}</div>)}</dl>;
