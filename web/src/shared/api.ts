import { useCallback, useEffect, useRef, useState } from 'react';
export class ApiError extends Error { status: number; code: string; fields: Record<string, string>;
  constructor(status: number, e: any) { super(e?.message ?? (status >= 500 || status === 404 ? 'The app could not be reached. Close it, open it again and retry.' : 'Something went wrong. Try again.')); this.status = status; this.code = e?.code ?? 'error'; this.fields = e?.fields ?? {}; } }
let onSignedOut = () => {};
export const setSignedOut = (f: () => void) => { onSignedOut = f; };
export async function api<T = any>(path: string, o: { method?: string; body?: unknown; key?: string } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + path, { method: o.method ?? (o.body !== undefined ? 'POST' : 'GET'), body: o.body === undefined ? undefined : JSON.stringify(o.body),
      headers: { 'x-requested-with': 'crestfield', ...(o.body !== undefined && { 'content-type': 'application/json' }), ...(o.key && { 'idempotency-key': o.key }) } });
  } catch { throw new ApiError(0, { code: 'offline', message: 'Could not reach the server. Check your connection and try again.' }); }
  const data = await res.json().catch(() => null);
  if (!res.ok) { if (res.status === 401 && data?.error?.code === 'unauthenticated') onSignedOut(); throw new ApiError(res.status, data?.error); }
  return data;
}
export const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
export type Load<T> = { data?: T; error?: ApiError; loading: boolean; reload: () => Promise<void> };
/** GET with loading/error state. Stale responses are dropped. */
export function useApi<T = any>(path: string | null): Load<T> {
  const [s, set] = useState<{ data?: T; error?: ApiError; loading: boolean }>({ loading: !!path }), n = useRef(0);
  const load = useCallback(async () => {
    if (!path) return; const me = ++n.current; set(x => ({ ...x, loading: true }));
    try { const data = await api<T>(path); if (me === n.current) set({ data, loading: false }); }
    catch (e) { if (me === n.current) set(x => ({ data: x.data, error: e as ApiError, loading: false })); }
  }, [path]);
  useEffect(() => { load(); }, [load]);
  return { ...s, reload: load };
}
/** Runs an action once at a time and keeps its error. */
export function useAction() {
  const [busy, setBusy] = useState(false), [error, setError] = useState<ApiError | null>(null), on = useRef(false);
  const run = async <T,>(f: () => Promise<T>): Promise<T | undefined> => {
    if (on.current) return; on.current = true; setBusy(true); setError(null);
    try { return await f(); } catch (e) { setError(e instanceof ApiError ? e : new ApiError(0, null)); if (!(e instanceof ApiError)) console.error(e); } finally { on.current = false; setBusy(false); }
  };
  return { busy, error, run, setError };
}
