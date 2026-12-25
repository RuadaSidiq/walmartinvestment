process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://crestfield:crestfield@localhost:5432/crestfield_test';
process.env.RESEND_API_KEY = '';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
const { pool, one, many } = await import('../src/db.ts');
await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
await (await import('../src/migrate.ts')).migrate();
const { baseline, TREASURY } = await import('../src/baseline.ts'); await baseline();
const { createApp } = await import('../src/app.ts');
const { hashSecret, sign, totpAt, totpStep } = await import('../src/crypto.ts');
const { settlePending } = await import('../src/provider.ts');
const { ledgerHealth } = await import('../src/reports.ts');
const { resetLimits } = await import('../src/http.ts');
const PW = 'correct-horse-9', PIN = '2580';
let server: Server, url: string;
class Client {
  cookie = ''; prefix: string; constructor(p = '') { this.prefix = p; }
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(url + '/api' + this.prefix + path, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'crestfield', 'idempotency-key': crypto.randomUUID(), cookie: this.cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.getSetCookie()[0]; if (set) this.cookie = set.split(';')[0];
    const txt = await res.text(); let data: any = txt; try { data = JSON.parse(txt); } catch {}
    return { status: res.status, data, headers: res.headers };
  }
  get(p: string) { return this.call('GET', p); }
  post(p: string, b: unknown = {}, h?: Record<string, string>) { return this.call('POST', p, b, h); }
}
const ok = (r: any, s = r.status < 300 ? r.status : 200) => { assert.equal(r.status, s, JSON.stringify(r.data)); return r.data; };
const err = (r: any, status: number, code?: string) => { assert.equal(r.status, status, JSON.stringify(r.data)); if (code) assert.equal(r.data.error.code, code); };
let n = 0;
const PROFILE = { country: 'Testland', address: '1 Test Street', dateOfBirth: '1990-01-01', documentType: 'Passport', idFront: true, idBack: true, ssn: '000-12-3456' };
async function customer(verified = true) {
  const c = new Client() as Client & { id: string; acc: string; email: string }; c.email = `user${++n}@test.example`;
  ok(await c.post('/register', { fullName: `User${String.fromCharCode(64 + n)} Tester`, email: c.email, password: PW, confirmPassword: PW }));
  const u = ok(await c.get('/me')).user; c.id = u.id; c.acc = u.accountNumber;
  ok(await c.post('/security/pin', { pin: PIN, password: PW }));
  if (verified) { ok(await c.call('PATCH', '/me', { fullName: `User${String.fromCharCode(64 + n)} Tester`, phone: '+00000000' + (100 + n) }));
    for (const w of ['email', 'phone']) { const { demoCode } = ok(await c.post(`/verify/${w}/send`)); ok(await c.post(`/verify/${w}/confirm`, { code: demoCode })); }
    ok(await c.post('/kyc', PROFILE));
    const k = (await one(pool, 'SELECT id FROM kyc_records WHERE user_id=$1', [c.id])).id; ok(await A.compliance.post(`/kyc/${k}/decide`, { approve: true })); }
  return c;
}
const A: Record<string, Client> = {};
const wallet = async (c: any) => ok(await c.get('/overview')).available;
const fund = async (c: any, amount: number) => ok(await A.finance.post('/treasury/move', { userId: c.id, direction: 'credit', amount, reason: 'Test funds' }));
const product = (cat: string, o: object = {}) => ({ categoryId: cat, name: 'Test product', description: 'A product for tests', imageId: null, productType: 'fixed_term', minAmount: 1000, maxAmount: 10_000_000, capacity: 20_000_000, method: 'simple', rateBps: 1200, fixedReturn: 0, durationValue: 12, durationUnit: 'months', frequency: 'maturity', startDate: null, maturityDate: null, earlyExitAllowed: true, earlyExitMinDays: 0, earlyExitFeeBps: 200, risk: 'low', terms: 'Terms for the automated test product.', requiresApproval: false, autoPayout: false, ...o });
let cat: string;
const publish = async (o = {}) => { const { productId } = ok(await A.investment_manager.post('/products', product(cat, o))); ok(await A.investment_manager.post(`/products/${productId}/status`, { action: 'publish' })); return productId as string; };
const invest = async (c: Client, id: string, amount: number, key: string = crypto.randomUUID()) => { const p = ok(await c.get('/products/' + id)); return c.post('/investments', { productId: id, versionId: p.version_id, amount, acceptTerms: true, pin: PIN }, { 'idempotency-key': key }); };

before(async () => {
  server = createApp().listen(0); await new Promise(r => server.once('listening', r)); url = 'http://localhost:' + (server.address() as any).port;
  for (const role of ['super_admin', 'finance', 'investment_manager', 'support', 'compliance', 'auditor']) {
    await pool.query('INSERT INTO admin_users(email,name,role_id,password_hash) VALUES ($1,$2,$2,$3)', [role + '@test.example', role, await hashSecret(PW)]);
    A[role] = new Client('/admin'); ok(await A[role].post('/login', { email: role + '@test.example', password: PW }));
  }
  cat = ok(await A.investment_manager.post('/categories', { name: 'Test' })).id;
});
after(async () => { const h = await ledgerHealth(); server.close(); await pool.end(); assert.ok(h.ok, 'ledger must balance after every test: ' + JSON.stringify(h)); });
test.beforeEach(() => resetLimits());

test('new accounts start at zero; admin sees them and sends funds from the $50bn treasury', async () => {
  assert.equal(TREASURY, 50_000_000_000 * 100);
  const c = await customer(false);
  assert.equal(await wallet(c), 0);
  assert.ok(ok(await A.finance.get('/customers')).rows.some((r: any) => r.id === c.id && r.balance === 0));
  const before = ok(await A.finance.get('/treasury')).balance;
  await fund(c, 25_000); assert.equal(await wallet(c), 25_000);
  assert.equal(ok(await A.finance.get('/treasury')).balance, before - 25_000);
});
test('sign-up checks, and the profile is required before a first transaction', async () => {
  const x = new Client(), reg = (o: object) => x.post('/register', { fullName: 'Esi Walker', email: 'new@test.example', password: PW, confirmPassword: PW, ...o });
  for (const [o, f] of [[{ fullName: 'Esi' }, 'fullName'], [{ fullName: 'Esi evil.com' }, 'fullName'], [{ confirmPassword: 'other-pass-1' }, 'confirmPassword'], [{ email: 'no' }, 'email']] as const) { const r = await reg(o); err(r, 400); assert.ok(r.data.error.fields[f], f); }
  const c = await customer(false), to = await customer(false); await fund(c, 50_000);
  const send = () => c.post('/transfers', { method: 'internal', account: to.acc, amount: 1000, pin: PIN });
  err(await send(), 403, 'profile_incomplete'); err(await c.post('/deposits', { method: 'momo', amount: 1000 }), 403, 'profile_incomplete'); err(await c.post('/withdrawals', { method: 'bank', account: '12345678', institution: 'Sandbox National Bank', amount: 100, pin: PIN }), 403, 'profile_incomplete');
  for (const [o, f] of [[{ ssn: '123-45-6789' }, 'ssn'], [{ idBack: false }, 'idBack'], [{ dateOfBirth: new Date().toISOString().slice(0, 10) }, 'dateOfBirth'], [{ dateOfBirth: '1990-02-31x' }, 'dateOfBirth'], [{ address: '' }, 'address'], [{ country: '' }, 'country']] as const) { const r = await c.post('/kyc', { ...PROFILE, ...o }); err(r, 400); assert.ok(r.data.error.fields[f], f); }
  ok(await c.post('/kyc', PROFILE)); err(await c.post('/kyc', PROFILE), 409); ok(await send());
  const k = await one(pool, 'SELECT * FROM kyc_records WHERE user_id=$1', [c.id]); assert.equal(k.test_ssn_last4, '3456'); assert.ok(!JSON.stringify([k, await many(pool, 'SELECT details FROM audit_logs')]).includes('000-12'));
  ok(await A.compliance.post(`/kyc/${k.id}/decide`, { approve: false, reason: 'Test rejection' })); err(await send(), 403, 'profile_incomplete');
});
test('large treasury sends need a second person', async () => {
  const c = await customer(false), body = { userId: c.id, direction: 'credit', amount: 100_000_000, reason: 'Large demo send' };
  assert.equal(ok(await A.super_admin.post('/treasury/move', body)).status, 'pending'); assert.equal(await wallet(c), 0);
  const q = ok(await A.finance.get('/treasury')).approvals[0];
  err(await A.super_admin.post('/treasury/approvals/' + q.id, { approve: true }), 403);
  ok(await A.finance.post('/treasury/approvals/' + q.id, { approve: true })); assert.equal(await wallet(c), 100_000_000);
  err(await A.finance.post('/treasury/approvals/' + q.id, { approve: true }), 409);
});
test('admin send is idempotent and debits cannot overdraw', async () => {
  const c = await customer(false), b = { userId: c.id, direction: 'credit', amount: 5000, reason: 'Retry test' }, h = { 'idempotency-key': 'same-key-123' };
  await Promise.all([1, 2, 3].map(() => A.finance.post('/treasury/move', b, h))); assert.equal(await wallet(c), 5000);
  err(await A.finance.post('/treasury/move', { ...b, direction: 'debit', amount: 5001 }), 422, 'insufficient_funds');
});
test('role permissions', async () => {
  const c = await customer(false);
  err(await A.support.post('/treasury/move', { userId: c.id, direction: 'credit', amount: 1, reason: 'Nope nope' }), 403);
  err(await A.auditor.post('/returns/run'), 403); err(await A.finance.post('/products', {}), 403); err(await A.auditor.get('/outbox'), 403);
  assert.match(ok(await A.support.get('/customers/' + c.id)).customer.email, /•/);
  assert.equal(ok(await A.compliance.get('/customers/' + c.id)).customer.email, c.email);
  err(await c.get('/admin/customers'), 401); err(await new Client().get('/overview'), 401);
  const sup = new Client('/admin'); sup.cookie = c.cookie.replace('cf_session', 'cf_admin'); err(await sup.get('/customers'), 401);
});
test('CSRF header and foreign origins are refused', async () => {
  err(await new Client().post('/login', {}, { 'x-requested-with': '' }), 403); err(await new Client().post('/login', {}, { origin: 'https://evil.example' }), 403);
});
test('internal transfer: replay, duplicate warning, key reuse, wrong PIN, self', async () => {
  const [a, b] = [await customer(), await customer()]; await fund(a, 100_000);
  const body = { method: 'internal', account: b.acc, amount: 10_000, pin: PIN }, key = { 'idempotency-key': 'transfer-key-1' };
  const [x, y] = await Promise.all([a.post('/transfers', body, key), a.post('/transfers', body, key)]);
  assert.equal(ok(x).id, ok(y).id); assert.equal(await wallet(a), 90_000); assert.equal(await wallet(b), 10_000);
  err(await a.post('/transfers', { ...body, amount: 1 }, key), 409, 'idempotency_mismatch');
  err(await a.post('/transfers', body), 409, 'possible_duplicate'); ok(await a.post('/transfers', { ...body, confirmDuplicate: true }));
  err(await a.post('/transfers', { ...body, pin: '1111' }), 403, 'wrong_pin'); err(await a.post('/transfers', { ...body, account: a.acc }), 400);
  err(await a.post('/transfers', { ...body, amount: -5 }), 400); err(await a.post('/transfers', { ...body, amount: 1.5 }), 400);
  err(await a.post('/transfers', { ...body, amount: 999_999 }), 422, 'insufficient_funds');
  const pdf = await a.get(`/transactions/${ok(x).id}/receipt.pdf`); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  const other = await customer(false); err(await other.get('/transactions/' + ok(x).id), 404);
});
test('concurrent spending cannot overdraw, crossing transfers do not deadlock', async () => {
  const [a, b] = [await customer(), await customer()]; await fund(a, 10_000); await fund(b, 10_000);
  const r = await Promise.all([6001, 6002, 6003, 6004].map(amount => a.post('/transfers', { method: 'internal', account: b.acc, amount, pin: PIN })));
  assert.equal(r.filter(x => x.status === 201).length, 1);
  const s = await Promise.all([1, 2, 3, 4].flatMap(k => [a.post('/transfers', { method: 'internal', account: b.acc, amount: 100 + k, pin: PIN }), b.post('/transfers', { method: 'internal', account: a.acc, amount: 100 + k, pin: PIN })]));
  assert.ok(s.every(x => x.status === 201), JSON.stringify(s.map(x => x.data?.error)));
  assert.equal(await wallet(a) + await wallet(b), 20_000);
});
test('limits by level and custom override; PIN lockout', async () => {
  const a = await customer(false), b = await customer(false); await fund(a, 1_000_000); ok(await a.post('/kyc', PROFILE));
  err(await a.post('/transfers', { method: 'internal', account: b.acc, amount: 50_001, pin: PIN }), 422, 'limit');
  ok(await a.post('/transfers', { method: 'internal', account: b.acc, amount: 50_000, pin: PIN })); ok(await a.post('/transfers', { method: 'internal', account: b.acc, amount: 49_000, pin: PIN }));
  err(await a.post('/transfers', { method: 'internal', account: b.acc, amount: 2000, pin: PIN }), 422, 'limit');
  ok(await A.compliance.post(`/customers/${a.id}/limits`, { perTx: null, daily: 500_000, reason: 'Raised for test' })); ok(await a.post('/transfers', { method: 'internal', account: b.acc, amount: 2000, pin: PIN }));
  err(await a.post('/withdrawals', { method: 'bank', account: '12345678', institution: 'Sandbox National Bank', amount: 100, pin: PIN }), 403, 'kyc_required');
  await Promise.all(Array.from({ length: 8 }, () => a.post('/transfers', { method: 'internal', account: b.acc, amount: 5, pin: '9182' })));
  err(await a.post('/transfers', { method: 'internal', account: b.acc, amount: 5, pin: PIN }), 423, 'pin_locked');
});
test('external payments: settle, fail with refund, signed webhooks only once', async () => {
  const a = await customer(); await fund(a, 100_000);
  const send = (account: string) => a.post('/transfers', { method: 'momo', account, institution: 'Sandbox Mobile Money', amount: 10_000, pin: PIN });
  const good = ok(await send('0550001234')), failing = ok(await send('0550000000')); assert.equal(good.fee, 125); assert.equal(good.status, 'pending');
  assert.equal(await wallet(a), 100_000 - 2 * 10_125);
  await settlePending(0);
  assert.equal(ok(await a.get('/transactions/' + good.id)).status, 'completed'); assert.equal(ok(await a.get('/transactions/' + failing.id)).status, 'failed'); assert.equal(await wallet(a), 100_000 - 10_125);
  ok(await A.finance.post(`/transactions/${good.id}/reconcile`));
  const dep = ok(await a.post('/deposits', { method: 'bank', amount: 7000 })), ref = (await one(pool, 'SELECT provider_ref FROM transactions WHERE id=$1', [dep.id])).provider_ref;
  const hook = (raw: string, ts: string, sig: string) => fetch(url + '/api/webhooks/sandbox', { method: 'POST', body: raw, headers: { 'x-timestamp': ts, 'x-signature': sig } });
  const raw = JSON.stringify({ id: 'evt1', providerRef: ref, status: 'success', amount: 7000 }), ts = String(Math.floor(Date.now() / 1000)), before = await wallet(a);
  assert.equal((await hook(raw, ts, 'f'.repeat(64))).status, 401); assert.equal((await hook(raw, String(+ts - 900), sign(raw, String(+ts - 900)))).status, 401);
  const wrong = JSON.stringify({ id: 'evt0', providerRef: ref, status: 'success', amount: 7_000_000 }); assert.equal((await hook(wrong, ts, sign(wrong, ts))).status, 409); assert.equal(await wallet(a), before);
  await Promise.all([1, 2, 3].map(() => hook(raw, ts, sign(raw, ts)))); const again = raw.replace('evt1', 'evt2'); await hook(again, ts, sign(again, ts));
  assert.equal(await wallet(a), before + 7000);
});
test('ledger refuses tampering and unbalanced journals', async () => {
  await assert.rejects(pool.query(`UPDATE ledger_accounts SET balance=balance+1 WHERE code='3000'`), /ledger entries/);
  await assert.rejects(pool.query('DELETE FROM ledger_entries'), /append-only/); await assert.rejects(pool.query('UPDATE audit_logs SET action=$1', ['x']), /append-only/);
  await assert.rejects(pool.query(`WITH j AS (INSERT INTO ledger_journals(description) VALUES ('x') RETURNING id) INSERT INTO ledger_entries(journal_id,account_id,side,amount,balance_after) SELECT j.id,(SELECT id FROM ledger_accounts WHERE code='1000'),'D',5,0 FROM j`), /unbalanced/);
});
test('investment lifecycle: terms preserved, accrual, maturity, funding gate, separation of duties', async () => {
  const c = await customer(); await fund(c, 50_000_000); const id = await publish();
  const calc = ok(await c.post(`/products/${id}/calculate`, { amount: 500_000 })); assert.equal(calc.total, 60_000);
  const old = ok(await c.get('/products/' + id));
  const inv = ok(await invest(c, id, 5_000_000)); assert.equal(inv.projected_return, 600_000); assert.equal(await wallet(c), 45_000_000);
  ok(await A.investment_manager.call('PUT', '/products/' + id, product(cat, { rateBps: 300 }))); assert.equal(ok(await c.get('/products/' + id)).rate_bps, 1200, 'drafts stay private');
  ok(await A.investment_manager.post(`/products/${id}/status`, { action: 'publish' })); assert.equal(ok(await c.get('/products/' + id)).rate_bps, 300);
  assert.equal(ok(await c.get('/investments/' + inv.id)).rate_bps, 1200, 'contract keeps its version');
  err(await c.post('/investments', { productId: id, versionId: old.version_id, amount: 5000, acceptTerms: true, pin: PIN }), 409, 'terms_changed');
  await assert.rejects(pool.query('UPDATE investment_product_versions SET rate_bps=1 WHERE id=$1', [old.version_id]), /immutable/);
  ok(await A.super_admin.post('/demo-clock', { days: 100 })); const mid = ok(await c.get('/investments/' + inv.id)); assert.ok(mid.accrued_return > 0 && mid.accrued_return < 600_000);
  ok(await A.finance.post('/returns/run')); assert.equal(ok(await c.get('/investments/' + inv.id)).accrued_return, mid.accrued_return, 'rerun adds nothing');
  ok(await A.super_admin.post('/demo-clock', { days: 300 }));
  const pay = ok(await A.finance.get('/payouts?status=awaiting_approval')).rows.find((p: any) => p.investment_id === inv.id); assert.equal(pay.return_amount + pay.principal_amount, 5_600_000);
  err(await A.finance.post(`/payouts/${pay.id}/release`), 409); ok(await A.finance.post(`/payouts/${pay.id}/approve`)); err(await A.finance.post(`/payouts/${pay.id}/release`), 403);
  assert.equal(ok(await A.super_admin.post(`/payouts/${pay.id}/release`)).status, 'failed', 'no funded returns yet'); assert.equal(await wallet(c), 45_000_000);
  ok(await A.finance.post('/returns/fund', { productId: id, amount: 600_000, evidence: 'Verified test performance' }));
  const rel = await Promise.all([1, 2].map(() => A.super_admin.post(`/payouts/${pay.id}/release`))); assert.deepEqual(rel.map(r => ok(r).status).sort(), ['already_paid', 'paid']);
  assert.equal(await wallet(c), 50_600_000); const done = ok(await c.get('/investments/' + inv.id)); assert.equal(done.status, 'completed'); assert.equal(done.paid_return, 600_000);
  ok(await A.finance.post(`/payouts/${pay.id}/reconcile`));
  const st = await A.finance.get(`/investments/${inv.id}/statement.pdf`); assert.equal(st.status, 200);
});
test('automatic monthly payouts, approvals, capacity and early exit', async () => {
  const c = await customer(); await fund(c, 90_000_000);
  const m = await publish({ frequency: 'monthly', autoPayout: true }); ok(await A.finance.post('/returns/fund', { productId: m, amount: 12_000, evidence: 'Verified test performance' }));
  const i = ok(await invest(c, m, 100_000)); assert.equal(i.schedule.length, 12); ok(await A.super_admin.post('/demo-clock', { days: 35 }));
  assert.equal(ok(await c.get('/investments/' + i.id)).paid_return, 1000);
  const before = await wallet(c); ok(await c.post(`/investments/${i.id}/exit`, { pin: PIN })); assert.equal(await wallet(c), before + 98_000); err(await c.post(`/investments/${i.id}/exit`, { pin: PIN }), 409);
  const q = await publish({ requiresApproval: true, capacity: 1_000_000, maxAmount: 1_000_000 });
  const race = await Promise.all([invest(c, q, 600_000), invest(c, q, 600_000)]); assert.deepEqual(race.map(r => r.status).sort(), [201, 422]);
  const p = race.find(r => r.status === 201)!.data; assert.equal(p.status, 'pending_approval'); const w = await wallet(c);
  ok(await A.investment_manager.post(`/investments/${p.id}/decide`, { approve: false, reason: 'Not suitable' })); assert.equal(await wallet(c), w + 600_000);
  const p2 = ok(await invest(c, q, 700_000)); ok(await A.investment_manager.post(`/investments/${p2.id}/decide`, { approve: true })); assert.equal(ok(await c.get('/investments/' + p2.id)).status, 'active');
  err(await invest(await customer(false), q, 1000), 403, 'profile_incomplete'); const nk = await customer(false); ok(await nk.post('/kyc', PROFILE)); err(await invest(nk, q, 1000), 403, 'kyc_required');
});
test('two-factor sign-in, reused code, password reset, lockout, suspension', async () => {
  const c = await customer(false), { secret } = ok(await c.post('/security/totp/setup')); const code = totpAt(secret, totpStep() - 1); ok(await c.post('/security/totp/enable', { code }));
  const d = new Client(); assert.equal(ok(await d.post('/login', { email: c.email, password: PW })).mfaRequired, true); err(await d.get('/overview'), 401);
  err(await d.post('/login/totp', { code }), 400, 'bad_code'); ok(await d.post('/login/totp', { code: totpAt(secret, totpStep()) })); ok(await d.get('/overview'));
  ok(await new Client().post('/password/forgot', { email: c.email })); ok(await new Client().post('/password/forgot', { email: 'nobody@test.example' }));
  const msg = ok(await A.super_admin.get('/outbox?q=' + c.email)).rows[0].body, reset = msg.match(/\d{6}/)[0];
  ok(await new Client().post('/password/reset', { email: c.email, code: reset, password: 'another-pass-8' })); err(await d.get('/overview'), 401); err(await new Client().post('/password/reset', { email: c.email, code: reset, password: 'another-pass-9' }), 400);
  const s = await customer(false); ok(await A.compliance.post(`/customers/${s.id}/status`, { status: 'suspended', reason: 'Suspension test' })); err(await s.get('/overview'), 401); err(await new Client().post('/login', { email: s.email, password: PW }), 403, 'suspended');
  const l = await customer(false); for (let i = 0; i < 5; i++) err(await new Client().post('/login', { email: l.email, password: 'wrong-pass-1' }), 401); err(await new Client().post('/login', { email: l.email, password: PW }), 423, 'locked');
});
test('every admin list and report responds, in every format', async () => {
  for (const p of ['/overview', '/customers?q=user', '/kyc', '/treasury', '/transactions?type=transfer&external=1', '/fraud', '/products', '/categories', '/investments?q=user', '/payouts?status=overdue', '/returns/summary', '/returns/calendar', '/settings', '/admins', '/audit?q=login', '/outbox', '/reports']) ok(await A.super_admin.get(p));
  for (const { id } of ok(await A.super_admin.get('/reports')).rows) { ok(await A.auditor.get('/reports/' + id)); for (const f of ['csv', 'pdf']) { const r = await A.auditor.get(`/reports/${id}?format=${f}`); assert.equal(r.status, 200); if (f === 'csv') assert.match(r.data, /Demo: no real money/); } }
  err(await A.super_admin.get('/reports/constructor'), 404); err(await A.support.get('/reports'), 403);
  const s = ok(await A.super_admin.get('/settings')).settings.support; ok(await A.super_admin.call('PUT', '/settings/support', { ...s, hours: 'Always' })); assert.equal(ok(await new Client().get('/config')).support.hours, 'Always');
  err(await A.super_admin.call('PUT', '/settings/branding', { primary: 'red' }), 400);
  ok(await A.super_admin.call('PUT', '/settings/maintenance', { enabled: true, message: 'Back soon' })); err(await new Client().post('/login', {}), 503); ok(await A.super_admin.get('/overview')); ok(await A.super_admin.call('PUT', '/settings/maintenance', { enabled: false, message: '' }));
});
