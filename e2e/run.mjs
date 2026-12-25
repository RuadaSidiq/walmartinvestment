// Full journey through both apps in Chromium, on a throwaway database. Needs `npm run build` first.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import pg from 'pg';
const { chromium } = createRequire(import.meta.url)('playwright');
const db = process.env.E2E_DATABASE_URL ?? 'postgres://crestfield:crestfield@localhost:5432/crestfield_e2e', port = 4100, base = `http://localhost:${port}`, cred = `${tmpdir()}/crestfield-e2e-${process.pid}`;
const adminUrl = new URL(db); const name = adminUrl.pathname.slice(1); adminUrl.pathname = '/postgres';
assert.match(name, /e2e/, 'refusing to reset a database without e2e in its name');
const c = new pg.Client(adminUrl.href); await c.connect(); await c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); await c.query(`CREATE DATABASE "${name}"`); await c.end();
const env = { ...process.env, DATABASE_URL: db, PORT: String(port), APP_ORIGIN: base, DEMO_CREDENTIALS_FILE: cred, SEED_ADMIN_PASSWORD: '', RESEND_API_KEY: '' };
const seeded = spawnSync('node', ['server/src/seed.ts'], { env, encoding: 'utf8' }); assert.equal(seeded.status, 0, seeded.stderr);
const text = readFileSync(cred, 'utf8'); rmSync(cred); const adminPw = text.match(/Admin password.*: (.+)/)[1];
const server = spawn('node', ['server/src/index.ts'], { env, stdio: ['ignore', 'ignore', 'inherit'] });
for (let i = 0; i < 50; i++) { if (await fetch(base + '/api/health').then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 200)); }
mkdirSync('e2e/shots', { recursive: true });
const browser = await chromium.launch(), errors = []; let current, n = 0;
async function app(viewport) { const x = await browser.newContext({ viewport }), p = await x.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && !/status of 4\d\d/.test(m.text()) && errors.push(m.text())); return p; }
const step = async (label, f) => { await f(); console.log(`ok ${++n} ${label}`); };
const btn = (p, name, exact = true) => p.getByRole('button', { name, exact });
const phone = { width: 390, height: 844 }, desk = { width: 1360, height: 860 };
try {
  const me = current = await app(phone), boss = await app(desk), fin = await app(desk);
  const login = async (p, email) => { await p.goto(base + '/admin'); await p.getByLabel('Work email').fill(email); await p.getByLabel('Password').fill(adminPw); await btn(p, 'Sign in').click(); await p.getByRole('heading', { name: 'Demo treasury' }).waitFor(); };
  await Promise.all([login(boss, 'super.admin@crestfield.example'), login(fin, 'finance@crestfield.example')]);
  await step('customer registers from the public page and starts at zero', async () => {
    await me.goto(base); await me.getByRole('link', { name: 'Open a demo account' }).click(); await me.getByLabel('Full name').fill('Esi Walker'); await me.getByLabel('Email address').fill('esi@test.example'); const pw = async v => { await me.getByLabel('Password', { exact: true }).fill(v); await me.getByLabel('Confirm password').fill(v); }; await pw('short');
    await me.getByLabel(/I understand/).check(); await btn(me, 'Create account').click(); await me.getByText('Use at least 10 characters').first().waitFor(); await me.getByLabel('Password', { exact: true }).fill('made-up-pass-1'); await me.getByLabel('Confirm password').fill('made-up-pass-2'); await btn(me, 'Create account').click(); await me.getByText('The passwords do not match').first().waitFor(); await pw('made-up-pass-1'); await btn(me, 'Create account').click();
    await me.getByRole('heading', { name: 'Finish your profile' }).waitFor(); await me.getByRole('link', { name: 'Skip for now' }).first().click();
    await me.getByRole('heading', { name: 'Available, Esi' }).waitFor(); assert.equal(await me.locator('.money-now strong').innerText(), '$0.00');
  });
  await step('admin finds the new customer and sends demo funds', async () => {
    current = boss; await boss.getByRole('link', { name: 'All customers' }).click(); await boss.getByRole('link', { name: 'Esi Walker' }).click(); await btn(boss, 'Send demo funds').click(); const d = boss.getByRole('dialog');
    await d.getByLabel('Amount').fill('5000'); await d.getByLabel('Reason').fill('Welcome funds'); await btn(d, 'Send demo funds').click(); await boss.getByText('$5,000.00 sent to Esi Walker').waitFor(); await boss.getByText('Demo funds sent: Welcome funds').waitFor();
    current = me; await me.reload(); await me.getByText('$5,000.00').first().waitFor();
  });
  await step('customer verifies email, sets a PIN, and must finish the profile before sending', async () => {
    await me.getByRole('link', { name: 'Profile', exact: true }).click();
    { await btn(me, 'Verify').first().click(); const d = me.getByRole('dialog'); const code = await d.locator('.notice b').innerText(); await d.getByLabel('6-digit code').fill(code); await btn(d, 'Confirm').click(); await d.waitFor({ state: 'detached' }); }
    await btn(me, 'Create PIN').click(); const d = me.getByRole('dialog'); await d.getByLabel('New 4-digit PIN').fill('2580'); await d.getByLabel('Repeat PIN').fill('2580'); await d.getByLabel('Your password').fill('made-up-pass-1'); await btn(d, 'Save PIN').click(); await d.waitFor({ state: 'detached' });
    await me.goto(base + '/send'); await me.getByText('Finish your profile before your first transaction').waitFor(); assert.equal(await btn(me, 'Another customer', false).count(), 0); await me.getByRole('link', { name: 'Finish profile' }).click();
    await me.getByLabel('Country').selectOption('Ghana'); await me.getByLabel('Physical address').fill('2 Test Road, Accra'); await me.getByLabel('Date of birth').fill('1992-04-03'); await btn(me, 'Add test ID front').click(); await btn(me, 'Add test ID back').click(); await me.getByLabel('SSN (made-up)').fill('123456789');
    let left = false; me.on('request', r => { if (r.url().endsWith('/api/kyc') && r.postData()?.includes('123-45')) left = true; }); await btn(me, 'Finish profile').click(); await me.getByText('Use a made-up number that starts with 000').waitFor(); assert.ok(!left, 'a possibly real number must not leave the browser');
    await me.getByLabel('SSN (made-up)').fill('000123456'); await me.screenshot({ path: 'e2e/shots/finish.png', fullPage: true }); await btn(me, 'Finish profile').click(); await me.getByRole('heading', { name: 'Send money' }).waitFor(); await btn(me, 'Another customer', false).waitFor(); await me.goto(base + '/profile');
  });
  await step('biometric sign-in works with a platform authenticator', async () => {
    const cdp = await me.context().newCDPSession(me); await cdp.send('WebAuthn.enable'); await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await btn(me, 'Add this device').click(); await me.getByText('Biometric sign-in added').waitFor(); await btn(me, 'Sign out').click(); await btn(me, 'Use fingerprint or face').click(); await me.getByRole('heading', { name: 'Esi Walker' }).waitFor();
  });
  await step('compliance decision is approved in the admin queue', async () => { current = boss; await boss.getByRole('link', { name: 'Identity checks' }).click(); await btn(boss.getByRole('row', { name: /Esi Walker/ }), 'National ID, front and back').click(); await boss.getByRole('img', { name: 'Test National ID, back' }).waitFor(); await boss.screenshot({ path: 'e2e/shots/id.png' }); await btn(boss, 'Close').click(); await boss.getByRole('row', { name: /Esi Walker/ }).getByRole('button', { name: 'Approve' }).click(); await btn(boss.getByRole('dialog'), 'Approve').click(); await boss.getByText('Decision saved').waitFor(); });
  await step('internal transfer with review, PIN and receipt', async () => {
    current = me; await me.goto(base + '/send'); await btn(me, 'Another customer', false).click(); await me.getByLabel(/Account number, email/).fill('ama@demo.crestfield.example'); await btn(me, 'Check recipient').click(); await me.getByText('Ama M.').waitFor(); await me.getByLabel('Amount').fill('250'); await btn(me, 'Review').click(); await me.getByText('Free').waitFor();
    await me.getByLabel('Transaction PIN').fill('1470'); await btn(me, 'Send $250.00').click(); await me.getByText(/Wrong PIN/).waitFor(); await me.getByLabel('Transaction PIN').fill('2580'); await btn(me, 'Send $250.00').click(); await me.getByRole('heading', { name: 'All done' }).waitFor();
    const [dl] = await Promise.all([me.waitForEvent('download'), me.getByRole('link', { name: 'Download receipt' }).click()]); assert.match(dl.suggestedFilename(), /^CF-TRF-.*\.pdf$/);
  });
  await step('mobile money payment settles, a rejected one is refunded', async () => {
    for (const [acct, title] of [['0551112222', 'All done'], ['0551110000', 'Payment failed']]) { await me.goto(base + '/send'); await btn(me, 'Mobile money', false).click(); await me.getByLabel('Mobile number').fill(acct); await btn(me, 'Check recipient').click(); await me.getByLabel('Amount').fill('100'); await btn(me, 'Review').click(); await me.getByLabel('Transaction PIN').fill('2580'); await btn(me, 'Send $100.00').click(); await me.getByRole('heading', { name: title }).waitFor({ timeout: 15000 }); }
    await me.goto(base); assert.equal(await me.locator('.money-now strong').innerText(), '$4,648.75');
  });
  await step('sandbox deposit', async () => { await me.getByRole('link', { name: 'Add money' }).click(); await me.getByLabel('Amount').fill('351.25'); await btn(me, 'Continue').click(); await btn(me, 'Simulate successful payment').click(); await me.getByRole('heading', { name: 'Money added' }).waitFor(); });
  await step('admin creates and publishes a product, and the customer sees it', async () => {
    current = boss; await boss.goto(base + '/admin/products/new'); await boss.getByLabel('Name', { exact: true }).fill('Cold Store Note'); await boss.getByLabel('Category').selectOption({ label: 'Agriculture' }); await boss.getByLabel('Description').fill('Models finance for a shared cold store.'); await boss.getByLabel('Minimum').fill('100'); await boss.getByLabel('Maximum', { exact: true }).fill('5000'); await boss.getByLabel('Total capacity').fill('20000'); await boss.getByLabel('Rate per year (%)').fill('12'); await boss.getByLabel('Try an amount').fill('5000'); await boss.getByText('$5,600.00').waitFor();
    await btn(boss, 'Save draft').click(); await boss.getByRole('heading', { name: 'Cold Store Note', level: 1 }).waitFor(); await btn(boss, 'Publish').click(); await btn(boss.getByRole('dialog'), 'Publish').click(); await boss.getByText('Version 1 is live').waitFor();
    current = me; await me.goto(base + '/invest'); await me.getByRole('link', { name: /Cold Store Note/ }).click(); await me.getByRole('heading', { name: 'Cold Store Note', level: 1 }).waitFor();
  });
  await step('customer calculates, accepts the terms and invests', async () => {
    await me.getByLabel('Amount').fill('50'); await btn(me, 'Calculate').click(); await me.getByText('The minimum is $100.00.').waitFor(); await me.getByLabel('Amount').fill('1000'); await btn(me, 'Calculate').click(); await me.getByText('$1,120.00').waitFor(); await btn(me, 'Review and invest').click(); const d = me.getByRole('dialog'); await d.getByLabel('Transaction PIN').fill('2580'); assert.ok(await btn(d, 'Invest $1,000.00').isDisabled()); await d.getByLabel(/I have read/).check(); await btn(d, 'Invest $1,000.00').click(); await me.getByText('Investment confirmed').waitFor();
    await me.screenshot({ path: 'e2e/shots/investment.png', fullPage: true });
  });
  await step('investment matures: approve, blocked until funded, then paid', async () => {
    current = boss; await boss.goto(base + '/admin/returns'); await btn(boss, 'Move demo clock').click(); await boss.getByRole('dialog').getByLabel('Days').fill('366'); await btn(boss, 'Move forward').click(); await boss.getByRole('dialog').waitFor({ state: 'detached', timeout: 20000 });
    const row = boss.getByRole('row', { name: /Esi Walker/ }); await btn(row, 'Approve').click(); await btn(row, 'Release').click(); await btn(row, 'Retry').waitFor();
    await btn(boss, 'Returns funding').click(); await btn(boss.getByRole('row', { name: /Cold Store Note/ }), 'Fund').click(); const d = boss.getByRole('dialog'); await d.getByLabel('Amount').fill('120'); await d.getByLabel('Evidence of the return').fill('Performance report 1 (demo)'); await btn(d, 'Fund returns').click(); await d.waitFor({ state: 'detached' });
    await btn(boss, 'Payouts').click(); await btn(row, 'Retry').click(); await btn(row, 'Reconcile').click(); await row.getByText('Reconciled').waitFor(); await btn(boss, 'Calendar').click(); await boss.locator('.cal').waitFor(); await boss.screenshot({ path: 'e2e/shots/returns.png', fullPage: true });
    current = me; await me.goto(base); assert.equal(await me.locator('.money-now strong').innerText(), '$5,120.00');
  });
  await step('large send needs a second administrator', async () => {
    current = fin; await fin.getByRole('link', { name: 'Send demo funds' }).first().click(); await fin.getByRole('searchbox', { name: 'Customer' }).fill('Esi'); await btn(fin, /Esi Walker/, false).click(); await fin.getByLabel('Amount').fill('2,000,000'); await fin.getByLabel('Reason').fill('Large demo amount'); await btn(fin, 'Request approval').click(); await fin.getByText('Needs another administrator').waitFor();
    current = boss; await boss.goto(base + '/admin/treasury'); await btn(boss, 'Approve').click(); await boss.getByText('Approved and sent').waitFor(); current = me; await me.reload(); await me.getByText('$2,005,120.00').first().waitFor();
  });
  await step('settings reach the customer app, and maintenance mode closes it', async () => {
    current = boss; await boss.goto(base + '/admin/settings'); await boss.getByLabel('Hours').fill('Every day'); await btn(boss, 'Save').nth(1).click(); await boss.getByText('Contact and support saved').waitFor(); await me.goto(base + '/profile'); await me.getByText('Every day').waitFor();
    await btn(boss, 'Maintenance').click(); await boss.getByLabel('Close the customer app').check(); await btn(boss, 'Save').click(); await boss.getByText('Maintenance mode saved').waitFor(); await me.reload(); await me.getByText('We will be back soon').waitFor(); await boss.getByLabel('Close the customer app').uncheck(); const wait = boss.waitForResponse(r => r.url().endsWith('/settings/maintenance')); await btn(boss, 'Save').click(); await wait; await me.reload(); await me.getByText('Every day').waitFor();
    // The closed app answers 503 on purpose; nothing else may.
    for (let i = errors.length; i--;) if (/status of 503/.test(errors[i])) errors.splice(i, 1);
  });
  await step('every page renders without errors or sideways scrolling', async () => {
    const check = async (p, paths) => { for (const x of paths) { current = p; await p.goto(base + x); await p.waitForLoadState('networkidle'); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow on ' + x); assert.equal(await p.getByText('This did not load').count(), 0, x); assert.ok(await p.locator('.demo-bar').isVisible()); } };
    const admin = ['', '/customers', '/kyc', '/fraud', '/treasury', '/transactions', '/products', '/products/new', '/categories', '/investments', '/returns', '/reports', '/audit', '/settings', '/admins', '/outbox', '/account'].map(x => '/admin' + x);
    await Promise.all([check(me, ['/', '/activity', '/send', '/add', '/receive', '/withdraw', '/invest', '/portfolio', '/profile', '/finish-profile', '/notifications', '/nope']), check(boss, admin), fin.setViewportSize(phone).then(() => check(fin, admin))]);
  });
  assert.deepEqual(errors, []); console.log(`\n${n} journeys passed`);
} catch (e) { await current?.screenshot({ path: 'e2e/shots/failure.png', fullPage: true }); console.error(e, errors); process.exitCode = 1; }
finally { await browser.close(); server.kill(); }
