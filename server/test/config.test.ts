import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const load = (APP_ORIGIN: string, NODE_ENV = 'production') => spawnSync(process.execPath, ['--input-type=module', '-e', `const { config } = await import(${JSON.stringify(new URL('../src/config.ts', import.meta.url).href)}); console.log(JSON.stringify([config.origin, config.origins]))`],
  { cwd: fileURLToPath(new URL('.', import.meta.url)), encoding: 'utf8', env: { PATH: process.env.PATH, NODE_ENV, APP_ORIGIN, ENCRYPTION_KEY: 'a'.repeat(64), WEBHOOK_SECRET: 'b'.repeat(64) } });
test('production needs its public address, and can have several', () => {
  assert.match(load('').stderr, /APP_ORIGIN is required/); assert.match(load('https://a.example/').stderr, /plain addresses/);
  assert.deepEqual(JSON.parse(load('https://a.example, https://b.example').stdout), ['https://a.example', ['https://a.example', 'https://b.example']]);
  assert.deepEqual(JSON.parse(load('', 'development').stdout), ['http://localhost:4000', ['http://localhost:4000']]);
});
