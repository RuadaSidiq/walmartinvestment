import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Check, FileText, Upload } from 'lucide-react';
import { api, useAction, useApi } from '../shared/api.ts';
import { Button, ErrorNote, Field, Form, Loaded } from '../shared/ui.tsx';
import { useMe } from './App.tsx';
import { shrinkPage } from './Extras.tsx';
type File64 = { kind: 'jpg' | 'pdf'; data: string; name: string };
const PDF_MAX = 3_000_000;
const read = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] ?? ''); r.onerror = () => no(new Error('That file could not be opened.')); r.readAsDataURL(f); });
async function take(f: File): Promise<File64> {
  if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) return { kind: 'jpg', data: await shrinkPage(f), name: f.name };
  if (f.size > PDF_MAX) throw new Error('That PDF is too big. Use one under 3 MB, or a photo of it.');
  return { kind: 'pdf', data: await read(f), name: f.name };
}
/** Something our team asked for. The customer types it, adds a file, or both. */
export function InfoRequest() {
  const { id } = useParams(), q = useApi(`/requests/${id}`), { refresh } = useMe(), a = useAction(), up = useAction(), [text, setText] = useState(''), [file, setFile] = useState<File64 | null>(null);
  return <Loaded q={q}>{r => r.status !== 'open' ? <div className="stack slim sent-info"><i className="pop-mark"><Check size={30} /></i><h1>{r.status === 'cancelled' ? 'No longer needed' : 'Sent'}</h1><p>{r.status === 'cancelled' ? 'You do not need to send this anymore.' : 'Thank you. We have what you sent.'}</p><Link className="btn primary full" to="/">Go home</Link></div>
    : <div className="stack slim"><h1>{r.title}</h1><p className="pre">{r.reason}</p><Form className="panel" onSubmit={() => a.run(async () => { await api(`/requests/${id}`, { body: { text, ...(file && { file: { kind: file.kind, data: file.data } }) } }); await Promise.all([q.reload(), refresh()]); })}>
      <Field label="Your answer" error={a.error?.fields.text}><textarea rows={5} maxLength={5000} value={text} onChange={e => setText(e.target.value)} /></Field>
      <div className="id-photo"><label className={file?.kind === 'jpg' ? 'has' : ''}>{file?.kind === 'jpg' ? <img src={'data:image/jpeg;base64,' + file.data} alt="What you added" /> : file ? <FileText size={24} /> : <Upload size={24} />}<span>{up.busy ? 'Adding' : file ? <><Check size={16} />{file.kind === 'pdf' ? file.name : 'Photo added'}</> : 'Add a photo or PDF'}</span><input type="file" accept="image/*,application/pdf" aria-label="Add a photo or PDF" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) up.run(async () => setFile(await take(f))); }} /></label>{up.error && <small className="err" role="alert">{up.error.message}</small>}</div>
      {file && <button type="button" className="link self-center" onClick={() => setFile(null)}>Remove file</button>}
      <ErrorNote e={a.error} /><Button type="submit" className="full" busy={a.busy} disabled={up.busy || (!text.trim() && !file)}>Send</Button></Form></div>}</Loaded>;
}
