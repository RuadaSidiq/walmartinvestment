const LOGOS = new Set(['ally-bank', 'bank-of-america', 'capital-one', 'chase', 'citibank', 'discover-bank', 'fifth-third-bank', 'first-citizens-bank', 'hsbc-bank-usa', 'keybank', 'm-t-bank', 'navy-federal-credit-union', 'pnc-bank', 'regions-bank', 'santander-bank', 'td-bank', 'truist', 'u-s-bank', 'wells-fargo']);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** The bank's own mark, or its initials where we do not have one. The files are ours to serve, so no other site learns who someone pays. */
export function BankLogo({ name, size = 42 }: { name: string; size?: number }) {
  const s = slug(name), style = { width: size, height: size, borderRadius: size * .3, fontSize: size * .34 };
  if (LOGOS.has(s)) return <img className="bank-logo" src={`/banks/${s}.png`} alt="" width={size} height={size} style={style} />;
  return <i className="bank-logo" aria-hidden style={style}>{name.split(/[\s.&,-]+/).filter(w => w && !/^(of|the|and|in|for)$/i.test(w)).slice(0, 2).map(w => w[0]!.toUpperCase()).join('')}</i>;
}
