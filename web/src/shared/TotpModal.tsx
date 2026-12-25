import { useState } from 'react';
import { api, useAction } from './api.ts';
import { Button, ErrorNote, Field, Form, Modal } from './ui.tsx';
export function TotpModal({ secret, base, close, done }: { secret?: string; base: string; close: () => void; done: () => Promise<void> }) {
  const a = useAction(), [code, setCode] = useState('');
  return <Modal title={secret ? 'Turn on two-factor sign-in' : 'Turn off two-factor sign-in'} onClose={close}><Form onSubmit={() => a.run(async () => { await api(`${base}/security/totp/${secret ? 'enable' : 'disable'}`, { body: { code } }); await done(); })}>{secret ? <><p>Add this key to an authenticator app, then enter the code it shows.</p><code className="secret">{secret.match(/.{4}/g)!.join(' ')}</code></> : <p>Enter a code from your authenticator app to confirm.</p>}<Field label="6-digit code"><input inputMode="numeric" maxLength={6} autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} /></Field><ErrorNote e={a.error} /><Button type="submit" busy={a.busy} disabled={code.length !== 6}>Confirm</Button></Form></Modal>;
}
