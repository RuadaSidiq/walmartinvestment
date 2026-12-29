import express, { Router, type RequestHandler } from 'express';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { adminRoutes } from './admin.ts';
import { authRoutes, profileRoutes } from './auth.ts';
import { passkeyLogin, passkeyManage } from './passkeys.ts';
import { walletRoutes } from './wallet.ts';
import { investRoutes, publicProducts } from './invest.ts';
import { peopleRoutes } from './people.ts';
import { pushRoutes } from './push.ts';
import { handleWebhook } from './provider.ts';
import { csrf, limit, onError, uuid } from './http.ts';
import { AppError, missing } from './errors.ts';
import { emailLive } from './email.ts';
import { getSetting } from './settings.ts';
import { one, pool } from './db.ts';
import { BRAND, CURRENCY } from './brand.ts';
import { isProd } from './config.ts';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));
  app.use((_req, res, next) => {
    res.set({ 'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex, nofollow', ...(isProd && { 'Strict-Transport-Security': 'max-age=31536000' }) });
    next();
  });
  const api = Router();
  api.use((_q, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // Providers authenticate with a signature over the raw body, so this sits before JSON parsing and CSRF.
  api.post('/webhooks/payments', express.text({ type: '*/*', limit: '64kb' }), async (req, res) => { res.json(await handleWebhook(String(req.body), String(req.headers['x-timestamp'] ?? ''), String(req.headers['x-signature'] ?? ''))); });
  api.use(csrf, limit('api', 600, 60));
  api.use('/admin/media', express.json({ limit: '4mb' }));
  api.use('/kyc', express.json({ limit: '3mb' })); // two photos of an ID
  api.use('/requests', express.json({ limit: '4200kb' })); // a photo or PDF staff asked for
  api.use(express.json({ limit: '100kb' }));
  api.get('/config', async (_q, res) => {
    const m = await getSetting('maintenance');
    res.json({ brand: BRAND, invite: (await getSetting('access')).invite, currency: CURRENCY, branding: await getSetting('branding'), support: await getSetting('support'), maintenance: m.enabled ? m.message : null, emailLive });
  });
  api.get('/media/:id', async (req, res) => {
    const m = await one(pool, 'SELECT mime, data FROM media WHERE id=$1', [uuid(req.params.id)]); if (!m) throw missing();
    res.set({ 'Content-Type': m.mime, 'Cache-Control': 'public, max-age=31536000, immutable' }).send(m.data);
  });
  api.get('/public/products', async (_q, res) => { res.json({ rows: await publicProducts() }); });
  api.get('/health', async (_q, res) => { await pool.query('SELECT 1'); res.json({ ok: true }); });
  api.use('/admin', adminRoutes);
  const maintenance: RequestHandler = async (_q, _s, next) => { const m = await getSetting('maintenance'); if (m.enabled) throw new AppError(503, 'maintenance', m.message); next(); };
  api.use(maintenance, authRoutes, passkeyLogin, passkeyManage, profileRoutes, pushRoutes, peopleRoutes, walletRoutes, investRoutes);
  api.use(() => { throw missing(); });
  app.use('/api', api);
  const dist = fileURLToPath(new URL('../../web/dist', import.meta.url));
  if (existsSync(dist)) {
    app.use('/assets', express.static(dist + '/assets', { immutable: true, maxAge: '1y', fallthrough: false })); // hashed names
    app.use(express.static(dist, { index: false }));
    app.get(/^\/admin(\/.*)?$/, (_q, res) => res.sendFile(dist + '/admin.html'));
    app.get(/.*/, (_q, res) => res.sendFile(dist + '/index.html'));
  }
  app.use(onError);
  return app;
}
