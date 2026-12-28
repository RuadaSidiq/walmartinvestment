// Lays out the app the way Vercel expects (Build Output API v3): static files, one function, and the routes between them.
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { nodeFileTrace } from '@vercel/nft';
import { rolldown } from 'rolldown';
const out = '.vercel/output', fn = `${out}/functions/api.func`, entry = '.vercel/build/index.mjs';
rmSync(out, { recursive: true, force: true }); mkdirSync(fn, { recursive: true });
const b = await rolldown({ input: 'vercel/server.ts', platform: 'node', external: id => !/^[./]/.test(id) });
await b.write({ file: entry, format: 'esm', codeSplitting: false }); await b.close();
const { fileList } = await nodeFileTrace([entry], { base: process.cwd() });
for (const f of fileList) if (f !== entry && !f.startsWith('web')) { mkdirSync(dirname(join(fn, f)), { recursive: true }); cpSync(f, join(fn, f), { dereference: true }); }
cpSync(entry, `${fn}/index.mjs`);
cpSync('node_modules/pdfkit/js/data', `${fn}/node_modules/pdfkit/js/data`, { recursive: true }); // the fonts reports use
cpSync('server/fonts', `${fn}/server/fonts`, { recursive: true }); // and receipts
writeFileSync(`${fn}/package.json`, '{"type":"module"}');
writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({ runtime: 'nodejs24.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, supportsResponseStreaming: true, maxDuration: 60, regions: ['iad1'] }));
cpSync('web/dist', `${out}/static`, { recursive: true });
const headers = { // the same ones the app sends
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex, nofollow', 'Strict-Transport-Security': 'max-age=31536000' };
writeFileSync(`${out}/config.json`, JSON.stringify({ version: 3, routes: [
  { src: '/api(?:/.*)?', dest: '/api' },
  { src: '/.*', headers, continue: true },
  { src: '/assets/.*', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
  { handle: 'filesystem' },
  { src: '/banks/.*', status: 404 }, // a bank with no logo shows its initials
  { src: '/assets/.*', status: 404, headers: { 'Cache-Control': 'no-store' } },
  { src: '/admin(?:/.*)?', dest: '/admin.html' },
  { src: '/.*', dest: '/index.html' },
], crons: [{ path: '/api/cron', schedule: '10 5 * * *' }] }, null, 1));
