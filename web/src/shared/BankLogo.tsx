import { useState } from 'react';
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const none = new Set<string>();
/** The bank's own mark, or its initials where we do not have one. The files are ours to serve, so no other site learns who someone pays. */
export function BankLogo({ name, size = 42 }: { name: string; size?: number }) {
  const s = slug(name), [bad, setBad] = useState(''), style = { width: size, height: size, borderRadius: size * .3, fontSize: size * .34 };
  if (s && bad !== s && !none.has(s)) return <img className="bank-logo" src={`/banks/${s}.webp`} alt="" width={size} height={size} style={style} onError={() => { none.add(s); setBad(s); }} />;
  return <i className="bank-logo" aria-hidden style={style}>{name.split(/[\s.&,-]+/).filter(w => w && !/^(of|the|and|in|for)$/i.test(w)).slice(0, 2).map(w => w[0]!.toUpperCase()).join('')}</i>;
}
