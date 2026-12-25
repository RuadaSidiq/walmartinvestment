import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { day, money, short } from './format.ts';
type Fmt = (n: number) => string;
function useWidth() { const ref = useRef<HTMLDivElement>(null), [w, set] = useState(600); useEffect(() => { const o = new ResizeObserver(e => set(Math.max(240, e[0].contentRect.width))); o.observe(ref.current!); return () => o.disconnect(); }, []); return [ref, w] as const; }
function scale(max: number, integer = false) { if (max <= 0) max = integer ? 4 : 400; const raw = max / 4, p = 10 ** Math.floor(Math.log10(raw)); let step = [1, 2, 2.5, 5, 10].find(m => m * p >= raw)! * p; if (integer) step = Math.max(1, Math.ceil(step)); return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step); }
const dm = (d: string) => day(d).replace(/ \d{4}$/, '');
export function ChartCard({ title, sub, children, table }: { title: string; sub?: ReactNode; children: ReactNode; table: { head: string[]; rows: ReactNode[][] } }) {
  return <section className="card chart-card"><header><h2>{title}</h2>{sub && <p>{sub}</p>}</header>{children}
    <details><summary>View as table</summary><div className="table-wrap"><table><thead><tr>{table.head.map((h, i) => <th key={h} className={i ? 'n' : ''}>{h}</th>)}</tr></thead><tbody>{table.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={j ? 'n' : ''}>{c}</td>)}</tr>)}</tbody></table></div></details></section>;
}
export type Series = { name: string; color: string; values: number[] };
/** One or more lines on a single axis, with a crosshair and tooltip. */
export function LineChart({ days, series, fmt = money, axis = short, integer, height = 210 }: { days: string[]; series: Series[]; fmt?: Fmt; axis?: Fmt; integer?: boolean; height?: number }) {
  const [ref, w] = useWidth(), [at, setAt] = useState<number | null>(null), id = useId();
  const ticks = scale(Math.max(...series.flatMap(s => s.values), 0), integer), top = ticks[ticks.length - 1], L = 58, R = 14, T = 12, B = 26, n = days.length;
  const x = (i: number) => L + (w - L - R) * (n < 2 ? .5 : i / (n - 1)), y = (v: number) => T + (height - T - B) * (1 - v / top);
  const move = (px: number) => setAt(Math.max(0, Math.min(n - 1, Math.round((px - L) / (w - L - R) * (n - 1)))));
  const every = Math.max(1, Math.ceil(n / Math.floor((w - L) / 80)));
  return <div className="chart" ref={ref}>{series.length > 1 && <div className="legend">{series.map(s => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>}
    <div className="plot"><svg width={w} height={height} role="img" aria-labelledby={id} tabIndex={0} onPointerMove={e => move(e.clientX - e.currentTarget.getBoundingClientRect().left)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
      onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setAt(a => Math.max(0, Math.min(n - 1, (a ?? n) + (e.key === 'ArrowLeft' ? -1 : 1)))); } }}>
      <title id={id}>{series.map(s => `${s.name}, latest ${fmt(s.values[n - 1])}`).join('; ')}</title>
      {ticks.map(t => <g key={t}><line x1={L} x2={w - R} y1={y(t)} y2={y(t)} className="grid" /><text x={L - 8} y={y(t) + 4} textAnchor="end">{axis(t).replace('.00', '')}</text></g>)}
      {days.map((d, i) => (n - 1 - i) % every === 0 && <text key={d} x={x(i)} y={height - 6} textAnchor={i === n - 1 ? 'end' : 'middle'}>{dm(d)}</text>)}
      {series.map(s => { const p = s.values.map((v, i) => `${x(i)},${y(v)}`).join('L'); return <g key={s.name}>{series.length === 1 && <path d={`M${x(0)},${y(0)}L${p}L${x(n - 1)},${y(0)}Z`} fill={s.color} opacity=".1" />}<path d={'M' + p} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /></g>; })}
      {at !== null && <line x1={x(at)} x2={x(at)} y1={T} y2={height - B} className="cross" />}
      {series.map(s => <circle key={s.name} cx={x(at ?? n - 1)} cy={y(s.values[at ?? n - 1])} r="4.500" fill={s.color} className="dot" />)}
    </svg>{at !== null && <div className="tip" style={{ left: Math.min(Math.max(x(at), 90), w - 90) }}><b>{day(days[at])}</b>{series.map(s => <span key={s.name}><i style={{ background: s.color }} />{s.name}<em>{fmt(s.values[at])}</em></span>)}</div>}</div></div>;
}
/** Horizontal magnitude bars, one hue, value at the tip. */
export function Bars({ rows, fmt = short }: { rows: { label: string; value: number }[]; fmt?: Fmt }) {
  const max = Math.max(...rows.map(r => r.value), 1);
  return <ul className="bars">{rows.map(r => <li key={r.label} title={`${r.label}: ${money(r.value)}`}><span>{r.label}</span><div><i style={{ width: `${Math.max(1, r.value / max * 78)}%` }} /><b>{fmt(r.value)}</b></div></li>)}</ul>;
}
export const Progress = ({ value, max, label }: { value: number; max: number; label: string }) => <div className="progress" role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max}><i style={{ width: `${max ? Math.min(100, value / max * 100) : 0}%` }} /></div>;
