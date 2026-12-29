import { createPortal } from 'react-dom';
import { cloneElement, createContext, useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactElement, type ReactNode } from 'react';
import { MessageCircle, AlertTriangle, Check, CheckCircle2, Eye, EyeOff, ChevronLeft, ChevronRight, Clock, Inbox, Loader2, X, XCircle, CircleSlash } from 'lucide-react';
import type { ApiError, Load } from './api.ts';
import { api } from './api.ts';
import { cents, nice, setSymbol } from './format.ts';

export type Config = { brand: string; invite: boolean; currency: { symbol: string }; branding: { primary: string; accent: string; logoId: string | null; tagline: string }; support: any; emailLive: boolean; maintenance: string | null };
const Ctx = createContext<Config>(null!); export const useConfig = () => useContext(Ctx);
const ToastCtx = createContext<(m: string) => void>(() => {}); export const useToast = () => useContext(ToastCtx);
const readable = (hex: string) => { const [r, g, b] = [1, 3, 5].map(i => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b > .3 ? '#14241b' : '#ffffff'; };
export function Root({ children }: { children: ReactNode }) {
  const [c, set] = useState<Config>(), [err, setErr] = useState(''), [toast, setToast] = useState(''), t = useRef(0);
  const load = () => { setErr(''); api<Config>('/config').then(c => { setSymbol(c.currency.symbol); const s = document.documentElement.style; s.setProperty('--primary', c.branding.primary); s.setProperty('--on-primary', readable(c.branding.primary)); s.setProperty('--accent', c.branding.accent); s.setProperty('--on-accent', readable(c.branding.accent)); set(c); }).catch(e => setErr(e.message)); };
  useEffect(load, []);
  const show = (m: string) => { setToast(m); clearTimeout(t.current); t.current = window.setTimeout(() => setToast(''), 4000); };
  if (!c) return <div className="center-page">{err ? <Failed error={err} retry={load} /> : <Spinner />}</div>;
  return <Ctx.Provider value={c}><ToastCtx.Provider value={show}>
    {children}
    <div className="toast-wrap" aria-live="polite">{toast && <div className="toast"><Check size={16} />{toast}</div>}</div>
  </ToastCtx.Provider></Ctx.Provider>;
}
export function Logo({ light, tag }: { light?: boolean; tag?: string }) {
  const c = useConfig();
  return <span className={'logo' + (light ? ' light' : '')}>{c.branding.logoId ? <img src={`/api/media/${c.branding.logoId}`} alt="" /> :
    <svg viewBox="0 0 32 32" aria-hidden><path d="M4 23C9 11 12 8 16 8s7 3 12 15M10.500 24c2.500-5.500 3.500-7.500 5.500-7.500s3 2 5.500 7.500" fill="none" stroke="currentColor" strokeWidth="3.200" strokeLinecap="round" /></svg>}<b>{c.brand}</b>{tag && <em>{tag}</em>}</span>;
}
const TINTS = [['#123B2A', '#C8F169'], ['#CFE0D5', '#123B2A'], ['#E6D3A3', '#4A3508'], ['#C9D8E8', '#1F3A57'], ['#EBCBBE', '#6B2A18']];
/** A person's picture, or their initials on a colour that stays the same for that name. */
export function Avatar({ name, photo, size = 40 }: { name: string; photo?: string | null; size?: number }) {
  const [broken, setBroken] = useState<string | null>(null), w = name.trim().split(/\s+/), [bg, fg] = TINTS[[...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % TINTS.length];
  return photo && broken !== photo ? <img className="avatar" src={photo} alt="" width={size} height={size} loading="lazy" decoding="async" onError={() => setBroken(photo)} /> : <span className="avatar" aria-hidden style={{ width: size, height: size, background: bg, color: fg, fontSize: size * .38 }}>{((w[0]?.[0] ?? '') + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase()}</span>;
}
export const Spinner = () => <Loader2 className="spin" aria-label="Loading" />;
type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'accent' | 'ghost' | 'danger' | 'plain'; busy?: boolean; small?: boolean };
export const Button = ({ kind = 'primary', busy, small, children, className = '', ...p }: BtnProps) => <button type="button" {...p} className={`btn ${kind} ${small ? 'small' : ''} ${className}`} disabled={p.disabled || busy}>{busy && <Loader2 className="spin" size={16} />}{children}</button>;
export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string; children: ReactElement<any> }) {
  const id = useId(), d = error ? id + 'e' : hint ? id + 'h' : undefined;
  return <div className={'field' + (error ? ' bad' : '')}><label htmlFor={id}>{label}</label>{cloneElement(children, { id, 'aria-invalid': !!error, 'aria-describedby': d })}{error ? <small id={id + 'e'} className="err">{error}</small> : hint && <small id={id + 'h'}>{hint}</small>}</div>;
}
export function MoneyInput({ value, onChange, big, ...p }: { value: string; onChange: (v: string) => void; big?: boolean } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>) {
  const c = useConfig();
  return <div className={'money-in' + (big ? ' big' : '')}><span>{c.currency.symbol}</span><input inputMode="decimal" autoComplete="off" placeholder="0.00" {...p} value={value} onChange={e => /^[\d,]*\.?\d{0,2}$/.test(e.target.value) && onChange(e.target.value)} /></div>;
}
export const PinInput = ({ value, onChange, ...p }: { value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'>) =>
  <input className="pin" type="password" inputMode="numeric" autoComplete="one-time-code" data-1p-ignore maxLength={4} placeholder="••••" {...p} value={value} onChange={e => onChange(e.target.value.replace(/\D/g, ''))} />;
/** A password box with an eye to see what was typed. */
export function Password(p: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [seen, setSeen] = useState(false), I = seen ? EyeOff : Eye;
  return <div className="secret-in"><input autoCapitalize="none" autoCorrect="off" spellCheck={false} {...p} type={seen ? 'text' : 'password'} /><button type="button" className="icon-btn" aria-label={seen ? 'Hide password' : 'Show password'} aria-pressed={seen} onClick={() => setSeen(!seen)}><I size={20} /></button></div>;
}
export const Check2 = ({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) => <label className="check"><input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} /><span>{children}</span></label>;
const TONE: Record<string, [string, any]> = {};
for (const s of ['completed', 'sent', 'active', 'paid', 'approved', 'published', 'cleared', 'reconciled']) TONE[s] = ['good', CheckCircle2];
for (const s of ['pending', 'pending_approval', 'awaiting_approval', 'scheduled', 'due', 'matured', 'paused', 'open', 'draft', 'held', 'queued']) TONE[s] = ['wait', Clock];
for (const s of ['failed', 'rejected', 'suspended', 'disabled', 'confirmed', 'overdue']) TONE[s] = ['bad', XCircle];
export function Status({ s, label }: { s: string; label?: string }) { const [t, I] = TONE[s] ?? ['mute', CircleSlash]; return <span className={'status ' + t}><I size={13} />{label ?? nice(s)}</span>; }
export const Notice = ({ tone = 'info', children, action }: { tone?: 'info' | 'warn' | 'bad'; children: ReactNode; action?: ReactNode }) => <div className={'notice ' + tone} role={tone === 'bad' ? 'alert' : undefined}><AlertTriangle size={17} /><div>{children}</div>{action}</div>;
export const ErrorNote = ({ e }: { e: ApiError | null | undefined }) => e ? <Notice tone="bad">{e.message}</Notice> : null;
export const Failed = ({ error, retry }: { error: string; retry?: () => void }) => <div className="empty"><AlertTriangle /><b>This did not load</b><p>{error}</p>{retry && <Button kind="ghost" onClick={retry}>Try again</Button>}</div>;
export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => <div className="empty"><Inbox /><b>{title}</b>{children && <p>{children}</p>}{action}</div>;
export function Loaded<T>({ q, children }: { q: Load<T>; children: (d: T) => ReactNode }) {
  if (q.data !== undefined) return <>{q.error && <ErrorNote e={q.error} />}{children(q.data)}</>;
  return q.error ? <Failed error={q.error.message} retry={q.reload} /> : <div className="skeletons" aria-busy="true" aria-label="Loading"><i /><i /><i /></div>;
}
export function Modal({ title, onClose, children, wide, pop }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; pop?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close(); }, []);
  // Placed on the page itself, so a dark panel around the button cannot recolour it.
  return createPortal(<dialog ref={ref} className={pop ? 'pop' : wide ? 'wide' : ''} aria-labelledby={pop ? undefined : id} aria-label={pop ? title : undefined} onCancel={e => { e.preventDefault(); onClose(); }} onMouseDown={e => e.target === ref.current && onClose()}>
    {pop ? children : <div className="modal"><header><h2 id={id}>{title}</h2><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><X size={20} /></button></header>{children}</div>}</dialog>, document.body);
}
export function Copyable({ text, children }: { text: string; children?: ReactNode }) { const toast = useToast(); return <button type="button" className="link" title="Copy" onClick={() => navigator.clipboard.writeText(text).then(() => toast('Copied'), () => toast(text))}>{children ?? text}</button>; }
/** Where a pop-up's button can take the customer. */
export const POP_LINKS: Record<string, string> = { '/send': 'Send money', '/add': 'Add money', '/withdraw': 'Withdraw', '/invest': 'See investments', '/finish-profile': 'Finish profile', '/profile#limits': 'See my limits', '/support': 'Contact support' };
const popLabel = (link?: string | null) => link?.startsWith('/requests/') ? 'Send it now' : link ? POP_LINKS[link] : undefined;
/** The pop-up a customer sees, and the preview staff see while they write it. */
export const PopCard = ({ title, body, link, busy, go, ok, children }: { title: string; body: string; link?: string | null; busy?: boolean; go?: () => void; ok?: () => void; children?: ReactNode }) => <div className="pop-card"><i className="pop-mark"><MessageCircle size={30} /></i><h2>{title}</h2><p>{body}</p>{children}
  <div className="pop-acts">{popLabel(link) && <Button className="full" busy={busy} onClick={go}>{popLabel(link)}</Button>}<Button className="full" kind={link ? 'ghost' : 'primary'} disabled={busy} onClick={ok}>{link?.startsWith('/requests/') ? 'Later' : 'OK'}</Button></div></div>;
export const Form = ({ onSubmit, children, className = '' }: { onSubmit: () => void; children: ReactNode; className?: string }) => <form noValidate className={'form ' + className} onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(); }}>{children}</form>;
export const Pager = ({ page, pages, go }: { page: number; pages: number; go: (p: number) => void }) => pages > 1 ? <nav className="pager" aria-label="Pages"><Button kind="ghost" small disabled={page <= 1} onClick={() => go(page - 1)}><ChevronLeft size={16} />Previous</Button><span>Page {page} of {pages}</span><Button kind="ghost" small disabled={page >= pages} onClick={() => go(page + 1)}>Next<ChevronRight size={16} /></Button></nav> : null;
export const Rows = ({ items }: { items: [string, ReactNode][] }) => <dl className="rows">{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
export const Tabs = ({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, string][] }) => <div className="tabs" role="group">{options.map(([v, l]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}</div>;
export function useDebounced<T>(v: T, ms = 300) { const [d, set] = useState(v); useEffect(() => { const t = setTimeout(() => set(v), ms); return () => clearTimeout(t); }, [v, ms]); return d; }
export const amountError = (s: string) => s && cents(s) === null ? 'Enter an amount such as 250.00' : undefined;
/** A product's uploaded picture, or a field plan drawn from its own numbers: shaded plots are capacity already taken. */
export function Art({ id, seed, filled = 0, cols = 8, rows = 5 }: { id?: string | null; seed: string; filled?: number; cols?: number; rows?: number }) {
  if (id) return <img className="art" src={`/api/media/${id}`} alt="" loading="lazy" />;
  let h = 7; for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const rnd = () => { h = (h * 1664525 + 1013904223) >>> 0; return h / 2 ** 32; };
  const cut = (n: number, size: number) => { const w = Array.from({ length: n }, () => .55 + rnd()), t = w.reduce((a, b) => a + b); let x = 0; return [0, ...w.map(v => x += v / t * size)]; };
  const xs = cut(cols, 320), skew = Array.from({ length: cols + 1 }, () => (rnd() - .5) * 26), ys = cut(rows, 200), total = cols * rows, taken = Math.round(Math.min(1, filled) * total);
  const at = (c: number, r: number) => `${(xs[c] + (c && c < cols ? skew[c] * (ys[r] / 200 - .5) : 0)).toFixed(1)},${(ys[r] + (r && r < rows ? skew[c] * .35 : 0)).toFixed(1)}`;
  return <svg className="art" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid slice" aria-hidden>{Array.from({ length: total }, (_, k) => { const c = Math.floor(k / rows), r = k % rows, tone = Math.floor(rnd() * 3), a = at(c, r), b = at(c + 1, r), d = at(c, r + 1), e = at(c + 1, r + 1), on = k < taken;
    const [ax, ay] = a.split(',').map(Number), [bx, by] = b.split(',').map(Number), [dx, dy] = d.split(',').map(Number), [ex, ey] = e.split(',').map(Number), n = 3 + tone * 2, across = (k + tone) % 2;
    return <g key={k}><path d={`M${a}L${b}L${e}L${d}Z`} className={on ? 'parcel on' : 'parcel t' + tone} />{Array.from({ length: n }, (_, i) => { const t = (i + 1) / (n + 1); return <path key={i} className={on ? 'furrow on' : 'furrow'} d={across ? `M${ax + (bx - ax) * t} ${ay + (by - ay) * t}L${dx + (ex - dx) * t} ${dy + (ey - dy) * t}` : `M${ax + (dx - ax) * t} ${ay + (dy - ay) * t}L${bx + (ex - bx) * t} ${by + (ey - by) * t}`} />; })}</g>; })}</svg>;
}
