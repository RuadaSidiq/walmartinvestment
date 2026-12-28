import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
/** Every bank logo in one file: a line of JSON, slug to [start, length], then the WebP pictures. Thousands of loose files would use up the host's daily upload limit. */
function bankLogos() { const b = readFileSync(at('banks.pack')), cut = b.indexOf(10) + 1; return Object.entries(JSON.parse(b.toString('utf8', 0, cut)) as Record<string, [number, number]>).map(([k, [i, n]]) => [k, b.subarray(cut + i, cut + i + n)] as const); }
export default defineConfig({
  plugins: [react(), { name: 'admin-routes', configureServer(s) { s.middlewares.use((req, _res, next) => { if (/^\/admin(\/|$)/.test(req.url ?? '') && !/\.\w+$/.test(req.url!)) req.url = '/admin.html'; next(); }); } },
    { name: 'bank-logos', generateBundle(this: any) { if (this.environment.name === 'client') for (const [k, source] of bankLogos()) this.emitFile({ type: 'asset', fileName: `banks/${k}.webp`, source }); },
      configureServer(s) { const all = new Map(bankLogos()); s.middlewares.use('/banks', (req, res) => { const b = all.get((req.url ?? '').slice(1).replace(/\.webp.*/, '')); res.statusCode = b ? 200 : 404; res.setHeader('Content-Type', 'image/webp'); res.end(b); }); } }],
  server: { port: 5173, proxy: { '/api': 'http://localhost:4000' } },
  build: { rollupOptions: { input: { customer: at('index.html'), admin: at('admin.html') } } },
});
