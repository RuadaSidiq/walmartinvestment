/** Both sides of a drawn sample card. The demo has no way to upload a photo of a real one. */
export function TestId({ side, name, type, country, born, number }: { side: 'front' | 'back'; name: string; type: string; country: string; born: string; number?: string }) {
  const t = (x: number, y: number, s: string, size = 11, o = 1, w = 600) => <text x={x} y={y} fontSize={size} fontWeight={w} opacity={o}>{s.length > 34 ? s.slice(0, 33) + '…' : s}</text>;
  return <svg className="test-id" viewBox="0 0 320 200" role="img" aria-label={`Test ${type}, ${side}`}><rect width="320" height="200" rx="8" className="paper" /><rect width="320" height="30" className="band" /><text x="14" y="20" fontSize="12" fontWeight="700" className="lime">TEST DOCUMENT, NOT REAL</text>
    {side === 'front' ? <><rect x="14" y="46" width="78" height="98" className="photo" /><circle cx="53" cy="84" r="17" className="head" /><path d="M23 144c0-24 13-36 30-36s30 12 30 36z" className="head" />
      {t(108, 58, type, 11, .7)}{t(108, 80, name, 16, 1, 700)}{t(108, 104, 'Born', 10, .7)}{t(108, 119, born)}{t(212, 104, 'Country', 10, .7)}{t(212, 119, country.length > 15 ? country.slice(0, 14) + '…' : country)}{t(108, 140, number ?? 'Number given on submission', 11, .7)}</>
      : <><rect y="44" width="320" height="30" className="band" />{t(14, 100, type + ', reverse side', 12)}{t(14, 120, 'Drawn for a demo. Not valid ID.', 10, .7)}{Array.from({ length: 44 }, (_, i) => <rect key={i} x={14 + i * 6.6} y="138" width={1 + (i * 7) % 4} height="38" className="ink" />)}</>}
    <text x="160" y="186" fontSize="11" fontWeight="700" textAnchor="middle" className="warn">{side === 'front' ? 'SAMPLE' : ''}</text></svg>;
}
