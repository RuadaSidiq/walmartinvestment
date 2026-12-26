// Runs the built output on this computer with the same routes, to test what Vercel will run. The function is copied out first, so a missing package shows.
import { cpSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { pathToFileURL } from 'node:url';
const out = '.vercel/output', { routes } = JSON.parse(readFileSync(`${out}/config.json`, 'utf8')), at = mkdtempSync(join(tmpdir(), 'fn-')); cpSync(`${out}/functions/api.func`, at, { recursive: true });
const app = (await import(pathToFileURL(join(at, 'index.mjs')).href)).default;
const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const file = p => { const f = join(out, 'static', normalize(p)); try { return statSync(f).isFile() ? f : null; } catch { return null; } };
createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname); const send = f => { res.setHeader('Content-Type', TYPE[extname(f)] ?? 'application/octet-stream'); res.end(readFileSync(f)); };
  for (const r of routes) {
    if (r.handle) { const f = file(path); if (f) return send(f); continue; }
    if (!new RegExp(`^${r.src}$`).test(path)) continue;
    if (r.dest === '/api') return app(req, res);
    for (const [k, v] of Object.entries(r.headers ?? {})) res.setHeader(k, v);
    if (r.status) { res.statusCode = r.status; return res.end(); }
    if (r.dest) return send(file(r.dest));
  }
}).listen(process.env.PORT);
