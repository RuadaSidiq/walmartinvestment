/** One spelling for each number. People type US numbers without a country code, so it is added here. */
export function phoneKey(s: string) {
  const d = s.trim().replace(/[\s().-]/g, '');
  return /^[2-9]\d{9}$/.test(d) ? '+1' + d : /^1[2-9]\d{9}$/.test(d) ? '+' + d : d;
}
