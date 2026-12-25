import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
if (existsSync('.env')) process.loadEnvFile('.env');
const env = process.env;
export const isProd = env.NODE_ENV === 'production';
function secret(name: string) {
  const v = env[name];
  if (v) {
    const key = Buffer.from(v, /^[0-9a-f]{64}$/i.test(v) ? 'hex' : 'base64'); // some hosts generate base64
    if (key.length !== 32) throw new Error(`${name} must be 32 bytes, as hex or base64`);
    return key;
  }
  if (isProd) throw new Error(`${name} is required in production`);
  return createHash('sha256').update('crestfield-dev-only-' + name).digest();
}
export const config = {
  // Background jobs hold session locks, which Neon's pooled address does not support.
  databaseUrl: (env.DATABASE_URL || env.NETLIFY_DB_URL)?.replace(/-pooler(\.[\w.-]+\.neon\.tech)/, '$1') ?? 'postgres://crestfield:crestfield@localhost:5432/crestfield',
  port: Number(env.PORT ?? 4000),
  origin: env.APP_ORIGIN || env.URL || 'http://localhost:4000',
  encryptionKey: secret('ENCRYPTION_KEY'),
  webhookSecret: secret('WEBHOOK_SECRET'),
  resendKey: env.RESEND_API_KEY ?? '',
  emailFrom: env.EMAIL_FROM ?? '',
};
if (config.resendKey && !config.emailFrom) throw new Error('EMAIL_FROM is required when RESEND_API_KEY is set');
