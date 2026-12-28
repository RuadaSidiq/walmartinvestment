import { useEffect, useState } from 'react';
import { ChevronRight, CircleCheck } from 'lucide-react';
import { BankLogo } from '../shared/BankLogo.tsx';
import { useApi } from '../shared/api.ts';
import { Field, useDebounced } from '../shared/ui.tsx';
export type Bank = { name: string; routing: string; askRouting?: boolean };
const digits = (s: string) => s.replace(/\D/g, '').slice(0, 9);
/** One box for either: nine digits find the bank, letters list the banks that match. */
export function BankPick({ value, onChange, errors }: { value: Bank | null; onChange: (b: Bank | null) => void; errors: Record<string, string> }) {
  const [q, setQ] = useState(''), number = /^[\d\s-]+$/.test(q), n = digits(q), full = number && n.length === 9, term = useDebounced(q.trim(), 180);
  const list = useApi(!number && term.length > 1 ? '/banks?q=' + encodeURIComponent(term) : null), one = useApi(full ? '/banks/' + n : null), known = full ? one.data : null;
  useEffect(() => { if (known?.name && !value) onChange({ name: known.name, routing: n }); }, [known]);
  if (value) return <><div className="picked-bank"><BankLogo name={value.name} /><span><b>{value.name}</b>{value.routing.length === 9 && !value.askRouting && <small>Routing number {value.routing}</small>}</span><CircleCheck size={20} aria-hidden /><button type="button" className="link" onClick={() => { setQ(''); onChange(null); }}>Change</button></div>
    {value.askRouting && <Field label="Routing number" hint="Several banks share this name. The routing number tells us which one." error={errors.routing}><input inputMode="numeric" autoComplete="off" value={value.routing} onChange={e => onChange({ ...value, routing: digits(e.target.value) })} /></Field>}</>;
  const typing = !number && q.trim().length > 1, ready = term === q.trim() && !list.loading;
  return <div className="stack-s"><Field label="Bank name or routing number" error={(full && known && !known.valid ? 'That routing number is not right. Check the 9 digits.' : undefined) ?? errors.routing ?? errors.institution}><input autoFocus autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="Chase or 021000021" value={q} onChange={e => setQ(e.target.value)} /></Field>
    <div aria-live="polite">{typing && list.data?.rows.length ? <ul className="people banks">{list.data.rows.map((b: Bank) => <li key={b.name}><button type="button" onClick={() => onChange(b)}><BankLogo name={b.name} /><span><b>{b.name}</b></span><ChevronRight size={18} /></button></li>)}</ul> : typing && ready && list.data ? <p className="mute">No bank matches “{term}”. Type its routing number instead.</p> : null}
      {full && known?.valid && !known.name && <Unknown routing={n} use={onChange} />}</div></div>;
}
function Unknown({ routing, use }: { routing: string; use: (b: Bank) => void }) {
  const [name, set] = useState('');
  return <div className="stack-s"><p className="mute">We could not find a bank with this number. Type its name to continue.</p><Field label="Name of the bank"><input autoComplete="off" maxLength={80} value={name} onChange={e => set(e.target.value)} /></Field><button type="button" className="btn ghost" disabled={name.trim().length < 2} onClick={() => use({ name: name.trim(), routing })}>Use this bank</button></div>;
}
