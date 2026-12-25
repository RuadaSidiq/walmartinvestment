import { Delete } from 'lucide-react';
import { useConfig } from '../shared/ui.tsx';
// On a touch screen the app shows its own keys, so the phone keyboard never covers the button.
export const touch = matchMedia('(pointer: coarse)').matches;
const Keys = ({ dot, press }: { dot?: boolean; press: (k: string) => void }) => <div className="keys">{['1', '2', '3', '4', '5', '6', '7', '8', '9', dot ? '.' : '', '0', '<'].map((k, i) => k ? <button type="button" key={i} aria-label={k === '<' ? 'Delete' : k === '.' ? 'Decimal point' : k} onPointerDown={e => e.preventDefault()} onClick={() => press(k)}>{k === '<' ? <Delete size={24} /> : k}</button> : <span key={i} />)}</div>;
const group = (s: string) => { const [a, b] = s.split('.'); return a.replace(/\B(?=(\d{3})+$)/g, ',') + (b === undefined ? '' : '.' + b); };
type P = { value: string; onChange: (v: string) => void; autoFocus?: boolean; id?: string };
export function AmountPad({ value, onChange, autoFocus, ...p }: P) {
  const c = useConfig(), put = (v: string) => { const s = v.replace(/,/g, '').replace(/^\./, '0.').replace(/^0+(?=\d)/, ''); if (/^\d{0,10}(\.\d{0,2})?$/.test(s)) onChange(s); }, shown = group(value);
  return <div className="amount-pad"><div className={'amount-in' + (shown.length > 9 ? ' long' : '')}><span>{c.currency.symbol}</span><input {...p} inputMode={touch ? 'none' : 'decimal'} autoComplete="off" autoFocus={autoFocus && !touch} placeholder="0" value={shown} style={{ width: `${[...(shown || '0')].reduce((w, c) => w + (/\d/.test(c) ? .575 : .24), .06)}em` }} onChange={e => put(e.target.value)} /></div>
    {touch && <Keys dot press={k => put(k === '<' ? value.slice(0, -1) : value + k)} />}</div>;
}
export function PinPad({ value, onChange, autoFocus, ...p }: P) {
  const put = (v: string) => { const s = v.replace(/\D/g, ''); if (s.length <= 4) onChange(s); };
  return <div className="pin-pad"><input {...p} className="pin" type="password" inputMode={touch ? 'none' : 'numeric'} autoComplete="one-time-code" data-1p-ignore maxLength={4} placeholder="••••" autoFocus={autoFocus && !touch} value={value} onChange={e => put(e.target.value)} />{touch && <Keys press={k => put(k === '<' ? value.slice(0, -1) : value + k)} />}</div>;
}
