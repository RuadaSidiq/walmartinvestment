import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export default defineConfig({
  plugins: [react(), { name: 'admin-routes', configureServer(s) { s.middlewares.use((req, _res, next) => { if (/^\/admin(\/|$)/.test(req.url ?? '') && !/\.\w+$/.test(req.url!)) req.url = '/admin.html'; next(); }); } }],
  server: { port: 5173, proxy: { '/api': 'http://localhost:4000' } },
  build: { rollupOptions: { input: { customer: at('index.html'), admin: at('admin.html') } } },
});
