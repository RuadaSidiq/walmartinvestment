import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
if (existsSync('.env')) process.loadEnvFile('.env');
const env = process.env;
export const isProd = env.NODE_ENV === 'production';
function secret(name: string) {
  const v = env[name];
  if (v) {
    if (!/^[0-9a-f]{64}$/i.test(v)) throw new Error(`${name} must be 32 bytes of hex`);
    return Buffer.from(v, 'hex');
  }
  if (isProd) throw new Error(`${name} is required in production`);
  return createHash('sha256').update('crestfield-dev-only-' + name).digest();
}
export const config = {
  databaseUrl: env.DATABASE_URL ?? 'postgres://crestfield:crestfield@localhost:5432/crestfield',
  port: Number(env.PORT ?? 4000),
  origin: env.APP_ORIGIN ?? 'http://localhost:4000',
  encryptionKey: secret('ENCRYPTION_KEY'),
  webhookSecret: secret('WEBHOOK_SECRET'),
  resendKey: env.RESEND_API_KEY ?? '',
  emailFrom: env.EMAIL_FROM ?? '',
};
if (config.resendKey && !config.emailFrom) throw new Error('EMAIL_FROM is required when RESEND_API_KEY is set');
