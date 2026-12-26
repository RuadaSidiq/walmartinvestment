// Full journey through both apps in Chromium, on a throwaway database. Needs `npm run build` first.
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import pg from 'pg';
import { sign } from '../server/src/crypto.ts';
const { chromium } = createRequire(import.meta.url)('playwright');
const db = process.env.E2E_DATABASE_URL ?? 'postgres://crestfield:crestfield@localhost:5432/crestfield_e2e', port = 4100, base = `http://localhost:${port}`, cred = `${tmpdir()}/crestfield-e2e-${process.pid}`;
const adminUrl = new URL(db); const name = adminUrl.pathname.slice(1); adminUrl.pathname = '/postgres';
assert.match(name, /e2e/, 'refusing to reset a database without e2e in its name');
const c = new pg.Client(adminUrl.href); await c.connect(); await c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`); await c.query(`CREATE DATABASE "${name}"`); await c.end();
const env = { ...process.env, DATABASE_URL: db, PORT: String(port), APP_ORIGIN: base, CREDENTIALS_FILE: cred, SEED_ADMIN_PASSWORD: '', RESEND_API_KEY: '' };
const seeded = spawnSync('node', ['server/src/seed.ts'], { env, encoding: 'utf8' }); assert.equal(seeded.status, 0, seeded.stderr);
// The sample people stand in for real sign-ups here, so they may be found by name.
let code; { const d = new pg.Client(db); await d.connect(); await d.query('UPDATE users SET is_demo=false'); code = (await d.query(`SELECT value->>'code' code FROM settings WHERE key='access'`)).rows[0].code; await d.end(); }
const text = readFileSync(cred, 'utf8'); rmSync(cred); const adminPw = text.match(/Admin password.*: (.+)/)[1];
const server = spawn('node', [process.env.E2E_SERVER ?? 'server/src/index.ts'], { env, stdio: ['ignore', 'ignore', 'inherit'] });
for (let i = 0; i < 50; i++) { if (await fetch(base + '/api/health').then(r => r.ok, () => false)) break; await new Promise(r => setTimeout(r, 200)); }
mkdirSync('e2e/shots', { recursive: true });
const browser = await chromium.launch(), errors = []; let current, n = 0;
async function app(viewport, more) { const x = await browser.newContext({ viewport, ...more }), p = await x.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && !/status of 4\d\d/.test(m.text()) && errors.push(m.text())); return p; }
const step = async (label, f) => { await f(); console.log(`ok ${++n} ${label}`); };
const btn = (p, name, exact = true) => p.getByRole('button', { name, exact });
const phone = { width: 390, height: 844 }, desk = { width: 1360, height: 860 };
try {
  const me = current = await app(phone, { isMobile: true, hasTouch: true }), boss = await app(desk), fin = await app(desk);
  const login = async (p, email) => { await p.goto(base + '/admin'); await p.getByLabel('Work email').fill(email); await p.getByLabel('Password', { exact: true }).fill(adminPw); await btn(p, 'Sign in').click(); await p.getByRole('heading', { name: 'Treasury' }).waitFor(); };
  await Promise.all([login(boss, 'super.admin@crestfield.example'), login(fin, 'finance@crestfield.example')]);
  await step('customer registers from the public page and starts at zero', async () => {
    await me.goto(base); await me.getByRole('link', { name: 'Open an account' }).first().click(); await me.getByLabel('Full name').fill('Esi Walker'); await me.getByLabel('Email address').fill('esi@test.example'); assert.equal(await me.getByLabel(/phone|code/i).count(), 0); const pw = async v => { await me.getByLabel('Password', { exact: true }).fill(v); await me.getByLabel('Confirm password').fill(v); }; await pw('short');
    await btn(me, 'Show password').first().tap(); assert.equal(await me.getByLabel('Password', { exact: true }).getAttribute('type'), 'text'); await me.screenshot({ path: 'e2e/shots/register.png' }); await btn(me, 'Hide password').tap(); assert.equal(await me.getByLabel('Password', { exact: true }).getAttribute('type'), 'password'); await btn(me, 'Create account').click(); await me.getByText('Use at least 10 characters').first().waitFor(); await me.getByLabel('Password', { exact: true }).fill('made-up-pass-1'); await me.getByLabel('Confirm password').fill('made-up-pass-2'); await btn(me, 'Create account').click(); await me.getByText('The passwords do not match').first().waitFor(); await pw('made-up-pass-1'); await btn(me, 'Create account').click();
    await me.getByRole('heading', { name: 'Get the Crestfield app' }).waitFor(); await me.screenshot({ path: 'e2e/shots/get-app.png' }); await btn(me, 'Continue without it').click(); await me.getByRole('heading', { name: 'Confirm your email' }).waitFor(); await me.locator('.notice b').waitFor(); await me.screenshot({ path: 'e2e/shots/confirm.png' }); await btn(me, 'Do this later').click(); { const alerts = btn(me, 'Not now'); await me.getByRole('heading', { name: 'Hi Esi, you have' }).or(alerts).waitFor(); if (await alerts.count()) await alerts.click(); }
    await me.getByRole('heading', { name: 'Hi Esi, you have' }).waitFor(); assert.equal(await me.locator('.money-now strong').innerText(), '$0.00');
  });
  await step('admin finds the new customer and sends funds', async () => {
    current = boss; await boss.getByRole('link', { name: 'All customers' }).click(); await boss.getByRole('link', { name: 'Esi Walker' }).click(); await btn(boss, 'Send funds').click(); const d = boss.getByRole('dialog');
    await d.getByLabel('Amount').fill('5000'); await d.getByLabel('Reason').fill('Welcome funds'); await btn(d, 'Send funds').click(); await boss.getByText('$5,000.00 sent to Esi Walker').waitFor(); await btn(boss, 'Ledger').click(); await boss.getByText('Funds sent: Welcome funds').waitFor();
    current = me; await me.reload(); await me.getByText('$5,000.00').first().waitFor();
  });
  await step('customer verifies email, sets a PIN, and must finish the profile before sending', async () => {
    await me.getByRole('link', { name: 'Profile', exact: true }).click();
    { await btn(me, 'Verify').first().click(); const d = me.getByRole('dialog'); const code = await d.locator('.notice b').innerText(); assert.match(code, /^\d{6}$/); await d.getByLabel('6-digit code').fill(code); await btn(d, 'Confirm').click(); await d.waitFor({ state: 'detached' }); }
    await btn(me, 'Security').click(); await btn(me, 'Create PIN').click(); const d = me.getByRole('dialog'); await d.getByLabel('New 4-digit PIN').fill('2580'); await d.getByLabel('Repeat PIN').fill('2580'); await d.getByLabel('Your password').fill('made-up-pass-1'); await btn(d, 'Save PIN').click(); await d.waitFor({ state: 'detached' });
    await me.goto(base + '/send'); await me.getByText('Finish your profile before your first transaction').waitFor(); assert.equal(await me.getByRole('searchbox').count(), 0); await me.getByRole('link', { name: 'Finish profile' }).click();
    await btn(me, 'Finish profile').click(); await me.getByText('Enter your address').waitFor(); await me.getByLabel('Phone number').fill('202 555 0147'); assert.equal(await me.getByLabel('Country').inputValue(), 'United States'); await me.getByLabel('Home address').fill('2 Test Road, Boston'); await me.getByLabel('Date of birth').fill('1992-04-03');
    await me.screenshot({ path: 'e2e/shots/finish.png', fullPage: true }); await btn(me, 'Finish profile').click(); await me.getByRole('heading', { name: 'Send money' }).waitFor(); await me.getByText('Your account is waiting for approval').waitFor(); await me.goto(base); await me.locator('.money-now').waitFor(); assert.equal(await me.getByText(/approv/i).count(), 0, 'approval is not mentioned before a transaction'); await me.goto(base + '/profile');
  });
  await step('an administrator on the customer page is shown the way', async () => {
    const x = await app(phone); await x.goto(base + '/login'); await x.getByLabel('Email').fill('auditor@crestfield.example'); await x.getByLabel('Password', { exact: true }).fill('wrong-pass-1'); await btn(x, 'Sign in').click(); await x.getByRole('link', { name: 'Create one' }).waitFor();
    await x.getByLabel('Password', { exact: true }).fill(adminPw); await btn(x, 'Sign in').click(); await x.getByRole('link', { name: 'Go to admin' }).click(); await x.getByLabel('Work email').waitFor(); await x.context().close();
  });
  await step('forgotten administrator password: the way there and back', async () => {
    const x = await app(phone); await x.goto(base + '/admin'); await btn(x, 'Forgot password?').click(); await x.getByLabel('Work email').fill('auditor@crestfield.example'); await btn(x, 'Email me a code').click();
    await x.getByLabel('6-digit code').fill('000000'); await x.getByLabel('New password').fill('made-up-pass-2'); await btn(x, 'Save password').click(); await x.getByText('That code is wrong or has expired.').waitFor(); await btn(x, 'Back to sign in').click(); await btn(x, 'Sign in').waitFor(); await x.context().close();
  });
  await step('biometric sign-in works with a platform authenticator', async () => {
    const cdp = await me.context().newCDPSession(me); await cdp.send('WebAuthn.enable'); await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await btn(me, 'Security').click(); await btn(me, 'Add this device').click(); await me.getByText('Biometric sign-in added').waitFor(); await btn(me, 'Account').click(); await btn(me, 'Sign out').click(); await btn(me, 'Use fingerprint or face').click(); await me.getByRole('heading', { name: 'Esi Walker' }).waitFor();
  });
  await step('admin approves the person, who can then transact', async () => { current = boss; await boss.getByRole('link', { name: 'Approve people', exact: true }).click(); await boss.getByRole('row', { name: /Esi Walker/ }).getByRole('button', { name: 'Approve' }).click(); await btn(boss.getByRole('dialog'), 'Approve').click(); await boss.getByText('Esi Walker can now make transactions').waitFor(); await boss.screenshot({ path: 'e2e/shots/approve.png' }); });
  await step('profile picture is shrunk on the phone and shown', async () => {
    current = me; await me.goto(base + '/profile'); const png = Buffer.from(await me.evaluate(() => { const c = document.createElement('canvas'); c.width = 900; c.height = 1400; const g = c.getContext('2d'); g.fillStyle = '#d08a1d'; g.fillRect(0, 0, 900, 1400); return c.toDataURL().split(',')[1]; }), 'base64');
    await me.getByLabel('Profile picture').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: png }); await me.getByText('Picture saved').waitFor(); const src = await me.locator('.photo img').getAttribute('src'); const head = Buffer.from(await (await me.request.get(base + src)).body()); assert.equal(head.readUInt16BE(0), 0xffd8);
  });
  await step('send: names are suggested, keypad, PIN, balance drops', async () => {
    const keys = async s => { for (const k of s) await btn(me, k === '.' ? 'Decimal point' : k).tap(); };
    await me.goto(base + '/send'); await me.getByText('Someone else').waitFor(); assert.equal(await btn(me, /^Kofi Boateng/, false).count(), 0, 'nobody is listed unasked'); await me.getByRole('searchbox', { name: 'Who to pay' }).fill('men'); await btn(me, /^Ama Mensah/, false).tap(); await keys('9999'); await me.getByText('You have $5,000.00 available').waitFor(); for (let i = 0; i < 4; i++) await btn(me, 'Delete').tap(); await keys('250'); assert.ok(!await me.locator('.top nav').isVisible(), 'the tab bar steps aside');
    await me.getByLabel('Note (optional)').fill('Lunch'); await btn(me, 'Continue with $250.00').tap(); await me.getByText('$4,750.00').waitFor(); await keys('1470'); await btn(me, 'Send $250.00').tap(); await me.getByText(/Wrong PIN/).waitFor(); await keys('2580'); await btn(me, 'Send $250.00').tap(); await me.getByRole('heading', { name: '$250.00 sent to Ama' }).waitFor(); await me.getByText('Your balance is now $4,750.00').waitFor();
    const [dl] = await Promise.all([me.waitForEvent('download'), me.getByRole('link', { name: 'Download receipt' }).click()]); assert.match(dl.suggestedFilename(), /^CF-TRF-.*\.pdf$/);
    await me.getByRole('link', { name: 'Done' }).tap(); await me.locator('.money-now strong', { hasText: '$4,750.00' }).waitFor(); await me.goto(base + '/send'); await me.getByRole('heading', { name: 'Recent' }).waitFor(); await btn(me, 'Ama Mensah').waitFor();
  });
  await step('money received shows up by itself while the app is open', async () => {
    const pal = await app(phone, { isMobile: true, hasTouch: true }); current = pal; await pal.goto(base + '/login'); await pal.getByLabel('Email').fill('ama@crestfield.example'); await pal.getByLabel('Password', { exact: true }).fill(text.match(/Customer password: (.+)/)[1]); await btn(pal, 'Sign in').click(); await pal.getByText('Esi Walker').first().waitFor(); await pal.goto(base + '/send');
    await pal.getByRole('searchbox').fill('Esi W'); await btn(pal, /^Esi Walker/, false).tap(); await pal.getByLabel('Amount').fill('1.25'); await btn(pal, 'Continue with $1.25').tap(); await me.goto(base); await me.locator('.money-now strong', { hasText: '$4,750.00' }).waitFor(); await pal.getByLabel('Transaction PIN').fill(text.match(/Customer PIN: (.+)/)[1]); await btn(pal, 'Send $1.25').tap(); await pal.getByRole('heading', { name: '$1.25 sent to Esi' }).waitFor();
    current = me; await me.locator('.money-now strong', { hasText: '$4,751.25' }).waitFor({ timeout: 25000 }); await me.getByText('Ama Mensah sent you $1.25').first().waitFor(); await pal.context().close();
  });
  const settle = async (status, type) => { const d = new pg.Client(db); await d.connect(); const t = (await d.query(`SELECT provider_ref, amount FROM transactions WHERE status='pending' AND type=$1`, [type])).rows[0]; await d.end(); const raw = JSON.stringify({ id: 'evt' + Math.random(), providerRef: t.provider_ref, status, amount: Number(t.amount) }), ts = String(Math.floor(Date.now() / 1000)); assert.equal((await fetch(base + '/api/webhooks/payments', { method: 'POST', body: raw, headers: { 'x-timestamp': ts, 'x-signature': sign(raw, ts) } })).status, 200); };
  const flip = async (name, on) => { await btn(boss, 'Switches').click(); await boss.getByRole('switch', { name }).click(); await boss.getByText(`${name} is ${on ? 'on' : 'off'}`).waitFor(); assert.equal(await boss.getByRole('switch', { name }).getAttribute('aria-checked'), String(on)); };
  await step('no bank connected: add, withdraw and bank payments all say so', async () => {
    current = me; for (const p of ['/add', '/withdraw']) { await me.goto(base + p); await me.getByRole('heading', { name: 'No bank is connected yet' }).waitFor(); assert.equal(await me.getByLabel('Amount').count(), 0); } await me.screenshot({ path: 'e2e/shots/no-bank.png' });
    await me.goto(base + '/send'); await me.getByText('No bank is connected yet').waitFor(); assert.ok(await btn(me, 'Bank account', false).isDisabled() && await btn(me, 'Mobile money', false).isDisabled());
  });
  await step('once connected, payments wait for the provider: settled, refunded, added, cancelled', async () => {
    current = boss; await boss.goto(base + '/admin/settings'); await flip('Bank', true); await flip('Mobile money', true); current = me;
    for (const [acct, status, title] of [['0551112222', 'success', 'All done'], ['0551110000', 'failed', 'Payment failed']]) { await me.goto(base + '/send'); await btn(me, 'Mobile money', false).click(); await me.getByLabel('Mobile number').fill(acct); await btn(me, 'Check recipient').click(); await me.getByLabel('Amount').fill('100'); await btn(me, 'Review').click(); await me.getByLabel('Transaction PIN').fill('2580'); await btn(me, 'Send $100.00').click(); await me.getByText('Waiting for the bank to confirm').waitFor(); await settle(status, 'transfer_momo'); await me.getByRole('heading', { name: title }).waitFor(); }
    await me.goto(base); assert.equal(await me.locator('.money-now strong').innerText(), '$4,650.00');
    const add = async () => { await me.goto(base); await me.getByRole('navigation', { name: 'Move money' }).getByRole('link', { name: 'Add' }).click(); await me.getByLabel('Amount').fill('350'); await btn(me, 'Continue').click(); await me.getByRole('heading', { name: 'Waiting for your bank' }).waitFor(); };
    await add(); await btn(me, 'Cancel').click(); await me.getByRole('heading', { name: 'Not added' }).waitFor(); await me.goto(base); assert.equal(await me.locator('.money-now strong').innerText(), '$4,650.00', 'nothing is added by asking');
    await add(); await settle('success', 'deposit'); await me.getByRole('heading', { name: 'Money added' }).waitFor();
    current = boss; await flip('Bank', false); await flip('Mobile money', false);
  });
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
    current = boss; await boss.goto(base + '/admin/returns'); await btn(boss, 'Move date forward').click(); await boss.getByRole('dialog').getByLabel('Days').fill('366'); await btn(boss, 'Move forward').click(); await boss.getByRole('dialog').waitFor({ state: 'detached', timeout: 20000 });
    const row = boss.getByRole('row', { name: /Esi Walker/ }); await btn(row, 'Approve').click(); await btn(row, 'Release').click(); await btn(row, 'Retry').waitFor();
    await btn(boss, 'Returns funding').click(); await btn(boss.getByRole('row', { name: /Cold Store Note/ }), 'Fund').click(); const d = boss.getByRole('dialog'); await d.getByLabel('Amount').fill('120'); await d.getByLabel('Evidence of the return').fill('Performance report 1'); await btn(d, 'Fund returns').click(); await d.waitFor({ state: 'detached' });
    await btn(boss, 'Payouts').click(); await btn(row, 'Retry').click(); await btn(row, 'Reconcile').click(); await row.getByText('Reconciled').waitFor(); await btn(boss, 'Calendar').click(); await boss.locator('.cal').waitFor(); await boss.screenshot({ path: 'e2e/shots/returns.png', fullPage: true });
    current = me; await me.goto(base); assert.equal(await me.locator('.money-now strong').innerText(), '$5,120.00');
  });
  await step('large send needs a second administrator', async () => {
    current = fin; await fin.getByRole('link', { name: 'Send funds' }).first().click(); await fin.getByRole('searchbox', { name: 'Customer' }).fill('Esi'); await btn(fin, /Esi Walker/, false).click(); await fin.getByLabel('Amount').fill('2,000,000'); await fin.getByLabel('Reason').fill('Large amount'); await btn(fin, 'Request approval').click(); await fin.getByText('Needs another administrator').waitFor();
    current = boss; await boss.goto(base + '/admin/treasury'); await btn(boss, 'Approve').click(); await boss.getByText('Approved and sent').waitFor(); current = me; await me.reload(); await me.getByText('$2,005,120.00').first().waitFor();
  });
  await step('add funds: type an amount, tap Add, the balance goes up', async () => {
    const n = s => Number(s.replace(/[$,]/g, '')); current = boss;
    for (const [path, at] of [['/admin', '.ov-lead strong'], ['/admin/treasury', '.treasury strong']]) {
      await boss.goto(base + path); const before = await boss.locator(at).innerText(); await btn(boss, 'Add funds').click(); const d = boss.getByRole('dialog'); assert.equal(await d.getByRole('heading').evaluate(h => getComputedStyle(h).color), 'rgb(32, 43, 37)'); await d.getByLabel('Amount to add').fill('1,000,000'); await boss.screenshot({ path: 'e2e/shots/add-funds.png' }); await btn(d, 'Add').click(); await boss.getByText('$1,000,000.00 added to your balance').waitFor();
      await boss.waitForFunction(([a, b]) => document.querySelector(a).innerText !== b, [at, before]); assert.equal(n(await boss.locator(at).innerText()) - n(before), 1_000_000);
    }
    await boss.goto(base + '/admin'); await btn(boss, 'Add funds').waitFor(); await boss.screenshot({ path: 'e2e/shots/overview-funds.png' }); await fin.goto(base + '/admin/treasury'); await fin.locator('.treasury').waitFor(); assert.equal(await btn(fin, 'Add funds').count(), 0);
  });
  await step('settings reach the customer app, and maintenance mode closes it', async () => {
    current = boss; await boss.goto(base + '/admin/settings'); await flip('Demo mode', false); await flip('Demo mode', true); await flip('Invite code', true); await boss.getByText('/register?code=' + code).waitFor(); { const x = await app(phone); await x.goto(base + '/register?code=' + code); assert.equal(await x.getByLabel('Invite code').inputValue(), code); await x.context().close(); } await flip('Invite code', false); await boss.screenshot({ path: 'e2e/shots/switches.png', fullPage: true }); await btn(boss, 'Brand and support').click(); await boss.getByLabel('Support email').fill('help@bbwallet.site'); await boss.getByLabel('Opening hours').fill('Every day'); await btn(boss, 'Save').nth(1).click(); await boss.getByText('Support saved').waitFor(); await me.goto(base + '/support'); await me.getByText('Open Every day').waitFor(); await me.getByRole('link', { name: 'help@bbwallet.site' }).waitFor();
    await btn(boss, 'Maintenance').click(); await boss.getByLabel('Close the customer app').check(); await btn(boss, 'Save').click(); await boss.getByText('Maintenance mode saved').waitFor(); await me.reload(); await me.getByText('We will be back soon').waitFor(); await boss.getByLabel('Close the customer app').uncheck(); const wait = boss.waitForResponse(r => r.url().endsWith('/settings/maintenance')); await btn(boss, 'Save').click(); await wait; await me.reload(); await me.getByText('Open Every day').waitFor();
    // The closed app answers 503 on purpose; nothing else may.
    for (let i = errors.length; i--;) if (/status of 503/.test(errors[i])) errors.splice(i, 1);
  });
  await step('staff limits, switches and the sub super administrator', async () => {
    current = boss; await boss.goto(base + '/admin/customers?'); await boss.getByRole('link', { name: 'Esi Walker' }).click(); await boss.getByLabel('One withdrawal').fill('75'); await boss.getByLabel('Times they can send in 24 hours').fill('3'); await boss.getByLabel('Reason for the limits').fill('Small account'); await btn(boss, 'Save limits').click(); await boss.getByText('Limits saved').waitFor();
    await boss.getByLabel('Send money').uncheck(); await btn(boss, 'Save changes').click(); await boss.getByRole('dialog').getByLabel('Reason').fill('Paused for checks'); await btn(boss.getByRole('dialog'), 'Save changes').click(); await boss.getByText('Account updated').waitFor(); await boss.screenshot({ path: 'e2e/shots/controls.png', fullPage: true });
    await me.goto(base + '/send'); await me.getByText('Sending is turned off on your account').waitFor(); await me.goto(base + '/profile#limits'); await me.getByText('$75.00').waitFor();
    await boss.getByLabel('Send money').check(); await btn(boss, 'Save changes').click(); await boss.getByRole('dialog').getByLabel('Reason').fill('Checks finished'); await btn(boss.getByRole('dialog'), 'Save changes').click(); await boss.getByRole('dialog').waitFor({ state: 'detached' });
    await boss.goto(base + '/admin/admins'); await btn(boss, 'Add administrator').click(); const d = boss.getByRole('dialog'); await d.getByLabel('Name').fill('Deputy Person'); await d.getByLabel('Email').fill('deputy@crestfield.example'); await d.getByLabel('Temporary password').fill('made-up-pass-9'); await d.getByLabel('Role').selectOption({ label: 'Sub Super Administrator' }); await btn(d, 'Save').click(); await boss.getByRole('row', { name: /Deputy Person/ }).getByText('Sub Super Administrator').waitFor();
  });
  await step('installable: manifest, icons, and a plain page when offline', async () => {
    current = me; await me.goto(base); const m = await (await me.request.get(base + '/manifest.webmanifest')).json(); assert.equal(m.display, 'standalone'); for (const i of m.icons) { const r = await me.request.get(base + i.src); assert.equal(r.headers()['content-type'], 'image/png'); }
    await me.evaluate(() => navigator.serviceWorker.ready); await me.reload(); await me.waitForFunction(() => navigator.serviceWorker.controller); await me.context().setOffline(true); await me.goto(base + '/activity'); await me.getByRole('heading', { name: 'You are offline' }).waitFor(); await me.context().setOffline(false); await me.getByRole('link', { name: 'Try again' }).click(); await me.locator('.money-now').waitFor();
    const kept = await me.evaluate(async () => (await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r => new URL(r.url).pathname)))).flat()); assert.ok(kept.length > 3 && !kept.some(p => /^\/(api|admin)/.test(p)), 'nothing private is stored: ' + kept); for (let i = errors.length; i--;) if (/ERR_INTERNET_DISCONNECTED/.test(errors[i])) errors.splice(i, 1);
  });
  await step('ID and SSN can be switched on, sent from a phone, and seen by staff', async () => {
    current = boss; await boss.goto(base + '/admin/settings'); await flip('Social Security number', true); await flip('Photo of ID, front and back', true);
    const x = current = await app(phone, { isMobile: true, hasTouch: true }); await x.goto(base + '/register'); await x.getByLabel('Full name').fill('Noah Carter'); await x.getByLabel('Email address').fill('noah@test.example'); await x.getByLabel('Password', { exact: true }).fill('made-up-pass-1'); await x.getByLabel('Confirm password').fill('made-up-pass-1'); await btn(x, 'Create account').click(); await x.getByRole('heading', { name: 'Get the Crestfield app' }).waitFor(); await x.goto(base + '/finish-profile');
    const png = Buffer.from(await x.evaluate(() => { const c = document.createElement('canvas'); c.width = 2400; c.height = 1500; const g = c.getContext('2d'); g.fillStyle = '#8fb8d0'; g.fillRect(0, 0, 2400, 1500); return c.toDataURL().split(',')[1]; }), 'base64'), id = { name: 'id.png', mimeType: 'image/png', buffer: png };
    await x.getByLabel('Phone number').fill('(202) 555-0188'); await x.getByLabel('Home address').fill('2 Test Road, Boston'); await x.getByLabel('Date of birth').fill('1991-02-03'); await x.getByLabel('Social Security number').pressSequentially('219099999'); assert.equal(await x.getByLabel('Social Security number').inputValue(), '219-09-9999'); await x.getByLabel('Front of your ID').setInputFiles(id); await x.getByText('Front added').waitFor(); await btn(x, 'Finish profile').click(); await x.getByText('Add a photo of the back').waitFor(); await x.getByLabel('Back of your ID').setInputFiles(id); await x.getByText('Back added').waitFor(); await x.screenshot({ path: 'e2e/shots/finish-id.png', fullPage: true }); await btn(x, 'Finish profile').click(); await x.locator('.money-now').waitFor(); await x.context().close();
    current = boss; await boss.goto(base + '/admin/kyc'); await boss.getByRole('row', { name: /Noah Carter/ }).getByText('SSN or ID on their page').click(); await boss.getByText('•••-••-9999').waitFor(); const src = await boss.getByRole('link', { name: 'See ID front' }).getAttribute('href'), jpg = await (await boss.request.get(base + src)).body(); assert.equal(jpg.readUInt16BE(0), 0xffd8); await boss.screenshot({ path: 'e2e/shots/identity.png', fullPage: true });
    await boss.goto(base + '/admin/settings'); await flip('Social Security number', false); await flip('Photo of ID, front and back', false);
  });
  await step('support: the customer writes, staff answer, the answer pops up', async () => {
    current = me; await me.goto(base); await me.getByRole('link', { name: 'Support' }).click(); await me.getByLabel('Your message').fill('Where is my card?'); await btn(me, 'Send message').click(); await me.getByText('We have your message').waitFor();
    current = boss; await boss.goto(base + '/admin/support'); await boss.getByRole('row', { name: /Where is my card/ }).getByRole('button', { name: 'Answer' }).click(); await boss.getByLabel('Your answer').fill('It is on its way.'); await btn(boss, 'Send answer').click(); await boss.getByText('Nothing').or(boss.getByText('No messages')).first().waitFor();
    current = me; await me.goto(base); await me.goto(base + '/notifications'); await me.getByText('It is on its way.').waitFor(); await me.screenshot({ path: 'e2e/shots/notifications.png' });
  });
  // Nothing a customer or colleague can see may call itself a demo. The one exception is the launch switch in Settings.
  await step('no demo or test wording on any screen, message, receipt or report', async () => {
    const BAD = /\b(demo|sandbox|test|testing|pretend|fake|dummy|simulat\w*|no real money|placeholder|lorem)\b/i, own = s => s.replace(/\S+@test\.example|2 Test Road, Boston/g, ''), hits = [];
    const look = async (p, paths) => { for (const x of paths) { await p.goto(base + x); await p.waitForLoadState('networkidle'); const t = own(await p.title() + '\n' + await p.locator('body').innerText()), h = t.match(new RegExp('.{0,40}' + BAD.source + '.{0,30}', 'i')); if (h) hits.push(x + ': ' + h[0]); } };
    const out = await app(phone), db2 = new pg.Client(db); await db2.connect(); const tx = (await db2.query('SELECT id FROM transactions')).rows.map(r => r.id), one = (await db2.query(`SELECT (SELECT id FROM users ORDER BY created_at LIMIT 1) u, (SELECT id FROM transactions WHERE type='opening') o, (SELECT id FROM transactions WHERE type='transfer_momo' LIMIT 1) m, (SELECT id FROM investments LIMIT 1) i`)).rows[0];
    await Promise.all([look(out, ['/', '/login', '/register', '/offline.html']), look(me, ['/', '/activity', '/send', '/add', '/receive', '/withdraw', '/invest', '/portfolio', '/profile', '/profile#security', '/finish-profile', '/notifications', '/support']),
      look(boss, ['', '/customers', '/customers/' + one.u, '/kyc', '/support', '/fraud', '/treasury', '/transactions', '/transactions/' + one.o, ...(one.m ? ['/transactions/' + one.m] : []), '/products', '/products/new', '/categories', '/investments', '/investments/' + one.i, '/returns', '/reports', '/admins', '/outbox', '/account'].map(x => '/admin' + x))]);
    await boss.goto(base + '/admin/settings'); for (const t of ['Brand and support', 'Fees and limits', 'Rules and approvals', 'Messages', 'Maintenance']) { await btn(boss, t).click(); await boss.waitForTimeout(150); const h = own((await boss.locator('main').innerText()).replace('Demo mode', '')).match(BAD); if (h) hits.push('settings ' + t + ': ' + h[0]); }
    for (const [t, col] of [['transactions', `description||metadata::text||coalesce(failure_reason,'')`], ['ledger_journals', 'description'], ['notifications', 'title||body'], ['message_outbox', `coalesce(subject,'')||body||status`], ['customer_profiles', `coalesce(address,'')||coalesce(country,'')`], ['users', 'email'], ['admin_users', 'email'], ['roles', 'name||description'], ['permissions', 'description']]) for (const r of (await db2.query(`SELECT DISTINCT ${col} v FROM ${t}`)).rows) if (BAD.test(own(r.v))) hits.push(t + ': ' + r.v.slice(0, 90));
    for (const f of ['manifest.webmanifest', 'sw.js']) if (/demo|sandbox|pretend/i.test(await (await me.request.get(`${base}/${f}`)).text())) hits.push(f);
    for (const r of (await (await boss.request.get(base + '/api/admin/reports')).json()).rows ?? []) { const t = await (await boss.request.get(`${base}/api/admin/reports/${r.id}?format=csv`)).text(); if (BAD.test(own(t))) hits.push('report ' + r.id + ': ' + own(t).match(BAD)[0]); }
    await db2.end(); assert.ok(tx.length > 10); assert.deepEqual(hits, []);
  });
  await step('every page renders without errors or sideways scrolling', async () => {
    const check = async (p, paths) => { for (const x of paths) { current = p; await p.goto(base + x); await p.waitForLoadState('networkidle'); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow on ' + x); assert.equal(await p.getByText('This did not load').count(), 0, x); } };
    await me.setViewportSize({ width: 340, height: 640 });
    const admin = ['', '/customers', '/kyc', '/support', '/fraud', '/treasury', '/transactions', '/products', '/products/new', '/categories', '/investments', '/returns', '/reports', '/audit', '/settings', '/admins', '/outbox', '/account'].map(x => '/admin' + x);
    await Promise.all([check(me, ['/', '/activity', '/send', '/add', '/receive', '/withdraw', '/invest', '/portfolio', '/profile', '/finish-profile', '/notifications', '/support', '/nope']), check(boss, admin), fin.setViewportSize(phone).then(() => check(fin, admin))]);
  });
  assert.deepEqual(errors, []); console.log(`\n${n} journeys passed`);
} catch (e) { await current?.screenshot({ path: 'e2e/shots/failure.png', fullPage: true }); console.error(e, errors); process.exitCode = 1; }
finally { await browser.close(); server.kill(); }
