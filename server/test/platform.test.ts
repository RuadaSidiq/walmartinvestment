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
const { report } = await import('../src/provider.ts');
const { ledgerHealth } = await import('../src/reports.ts');
const { resetLimits } = await import('../src/http.ts');
const { look } = await import('../src/email.ts');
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
let n = 0; const who = (n: number) => 'User' + String.fromCharCode(65 + Math.floor(n / 26), 97 + n % 26);
const JPG = '/9j/wAARCAAQABADASIAAhEBAxEB/9oACAEBAAA/AP/Z';
const PROFILE = { phone: '2025550100', country: 'Testland', address: '1 Test Street', dateOfBirth: '1990-01-01' };
async function customer(verified = true) {
  const c = new Client() as Client & { id: string; acc: string; email: string }; c.email = `user${++n}@test.example`;
  ok(await c.post('/register', { fullName: `${who(n)} Tester`, email: c.email, password: PW, confirmPassword: PW }));
  const u = ok(await c.get('/me')).user; c.id = u.id; c.acc = u.accountNumber;
  ok(await c.post('/security/pin', { pin: PIN, password: PW }));
  if (verified) { ok(await c.call('PATCH', '/me', { fullName: `${who(n)} Tester`, phone: '202555' + (1000 + n) }));
    for (const w of ['email', 'phone']) { const { code } = ok(await c.post(`/verify/${w}/send`)); ok(await c.post(`/verify/${w}/confirm`, { code })); }
    ok(await kyc(c, { ...PROFILE, phone: '(202) 555-' + (1000 + n) }));
    ok(await A.compliance.post(`/kyc/${c.id}/decide`, { approve: true })); }
  return c;
}
const A: Record<string, Client> = {};
/** Details come after a confirmed email. */
const kyc = async (c: Client, body: unknown) => { const { id } = ok(await c.get('/me')).user; await pool.query('UPDATE users SET email_verified_at=coalesce(email_verified_at,now()) WHERE id=$1', [id]); return c.post('/kyc', body); };
const wallet = async (c: any) => ok(await c.get('/overview')).available;
const fund = async (c: any, amount: number) => ok(await A.finance.post('/treasury/move', { userId: c.id, direction: 'credit', amount, reason: 'Test funds' }));
const product = (cat: string, o: object = {}) => ({ categoryId: cat, name: 'Test product', description: 'A product for tests', imageId: null, productType: 'fixed_term', minAmount: 1000, maxAmount: 10_000_000, capacity: 20_000_000, method: 'simple', rateBps: 1200, fixedReturn: 0, durationValue: 12, durationUnit: 'months', frequency: 'maturity', startDate: null, maturityDate: null, earlyExitAllowed: true, earlyExitMinDays: 0, earlyExitFeeBps: 200, risk: 'low', terms: 'Terms for the automated test product.', requiresApproval: false, autoPayout: false, ...o });
let cat: string;
const publish = async (o = {}) => { const { productId } = ok(await A.investment_manager.post('/products', product(cat, o))); ok(await A.investment_manager.post(`/products/${productId}/status`, { action: 'publish' })); return productId as string; };
const invest = async (c: Client, id: string, amount: number, key: string = crypto.randomUUID()) => { const p = ok(await c.get('/products/' + id)); return c.post('/investments', { productId: id, versionId: p.version_id, amount, acceptTerms: true, pin: PIN }, { 'idempotency-key': key }); };

const flip = (key: string, on: boolean) => A.super_admin.post('/access', { key, on });
before(async () => {
  server = createApp().listen(0); await new Promise(r => server.once('listening', r)); url = 'http://localhost:' + (server.address() as any).port;
  for (const role of ['super_admin', 'finance', 'investment_manager', 'support', 'compliance', 'auditor']) {
    await pool.query('INSERT INTO admin_users(email,name,role_id,password_hash) VALUES ($1,$2,$2,$3)', [role + '@test.example', role, await hashSecret(PW)]);
    A[role] = new Client('/admin'); ok(await A[role].post('/login', { email: role + '@test.example', password: PW }));
  }
  ok(await flip('bank', true));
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
  err(await send(), 403, 'profile_incomplete'); err(await c.post('/deposits', { method: 'bank', amount: 1000 }), 403, 'profile_incomplete'); err(await c.post('/withdrawals', { method: 'bank', account: '12345678', institution: 'Chase', amount: 100, pin: PIN }), 403, 'profile_incomplete');
  for (const [o, f] of [[{ dateOfBirth: new Date().toISOString().slice(0, 10) }, 'dateOfBirth'], [{ dateOfBirth: '1990-02-31x' }, 'dateOfBirth'], [{ address: '' }, 'address'], [{ country: '' }, 'country'], [{ phone: '12' }, 'phone'], [{ phone: undefined }, 'phone']] as const) { const r = await kyc(c, { ...PROFILE, ...o }); err(r, 400); assert.ok(r.data.error.fields[f], f); }
  ok(await kyc(c, PROFILE)); err(await kyc(c, PROFILE), 409); err(await send(), 403, 'awaiting_approval'); assert.ok(ok(await A.compliance.get('/kyc')).rows.some((r: any) => r.id === c.id && r.kyc_status === 'pending')); err(await A.support.post(`/kyc/${c.id}/decide`, { approve: true }), 403);
  ok(await A.compliance.post(`/kyc/${c.id}/decide`, { approve: true })); err(await A.compliance.post(`/kyc/${c.id}/decide`, { approve: true }), 409); ok(await send());
  // Someone who skipped the profile is still listed, and can be approved as they are.
  const s = await customer(false); await fund(s, 5_000); assert.ok(ok(await A.compliance.get('/kyc')).rows.some((r: any) => r.id === s.id && r.kyc_status === 'none')); ok(await A.super_admin.post(`/kyc/${s.id}/decide`, { approve: true })); ok(await s.post('/transfers', { method: 'internal', account: to.acc, amount: 1000, pin: PIN }));
  const k = await one(pool, 'SELECT * FROM kyc_records WHERE user_id=$1', [c.id]); assert.equal(k.document_number_enc, null); assert.equal(k.test_ssn_last4, null);
  ok(await A.compliance.post(`/customers/${c.id}/actions`, { action: 'recheck_id', reason: 'Test rejection' })); err(await send(), 403, 'profile_incomplete');
});
const second = async (on: boolean) => ok(await A.super_admin.call('PUT', '/settings/approvals', { on, treasuryThreshold: 100_000_000, payoutThreshold: 5_000_000 }));
test('large sends go straight through, unless a second person is switched on', async () => {
  const c = await customer(false), big = (amount = 100_000_000) => ({ userId: c.id, direction: 'credit', amount, reason: 'Large send' });
  assert.equal(ok(await A.finance.post('/treasury/move', big())).status, 'completed'); await second(true);
  const mail = async () => (await one(pool, `SELECT count(*)::int n FROM message_outbox WHERE subject LIKE 'Approval needed%'`)).n, n = await mail();
  try {
    assert.equal(ok(await A.super_admin.post('/treasury/move', big())).status, 'completed', 'a super administrator never waits'); assert.equal(await mail(), n);
    assert.equal(ok(await A.super_admin.get('/me')).approvals.on, false); assert.equal(ok(await A.finance.get('/me')).approvals.on, true);
    assert.equal(ok(await A.finance.post('/treasury/move', big())).status, 'pending'); assert.equal(await wallet(c), 200_000_000); assert.ok(await mail() > n);
    assert.equal(ok(await A.super_admin.get('/me')).waiting.approvals, 1); assert.equal(ok(await A.finance.get('/me')).waiting.approvals, 0); assert.equal(ok(await A.auditor.get('/me')).waiting.approvals, 0);
    const q = ok(await A.super_admin.get('/treasury')).approvals[0]; err(await A.finance.post('/treasury/approvals/' + q.id, { approve: true }), 403);
    ok(await A.super_admin.post('/treasury/approvals/' + q.id, { approve: true })); assert.equal(await wallet(c), 300_000_000); err(await A.super_admin.post('/treasury/approvals/' + q.id, { approve: true }), 409);
    ok(await A.finance.post('/treasury/move', big())); const mine = ok(await A.finance.get('/treasury')).approvals[0]; ok(await A.finance.post('/treasury/approvals/' + mine.id, { approve: false })); // taking back your own request is fine
    ok(await A.finance.post('/treasury/move', big()));
  } finally { await second(false); }
  const left = ok(await A.finance.get('/treasury')).approvals[0]; ok(await A.finance.post('/treasury/approvals/' + left.id, { approve: true })); assert.equal(await wallet(c), 400_000_000);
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
test('staff who sign in on the customer page are pointed to the admin, only with the right password', async () => {
  const x = new Client(); err(await x.post('/login', { email: 'auditor@test.example', password: PW }), 409, 'staff_login'); assert.equal(x.cookie, ''); err(await x.get('/me'), 401);
  err(await x.post('/login', { email: 'auditor@test.example', password: 'wrong-pass-1' }), 401, 'bad_login'); err(await x.post('/login', { email: 'nobody@test.example', password: PW }), 401, 'bad_login');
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
test('limits for everybody and custom override; PIN lockout', async () => {
  const a = await customer(), b = await customer(false); await fund(a, 1_000_000); const old = ok(await A.super_admin.get('/settings')).settings.levels;
  ok(await A.super_admin.call('PUT', '/settings/levels', old.map((l: any, i: number) => i === 2 ? { ...l, perTx: 50_000, daily: 100_000 } : l)));
  err(await a.post('/transfers', { method: 'internal', account: b.acc, amount: 50_001, pin: PIN }), 422, 'limit');
  ok(await a.post('/transfers', { method: 'internal', account: b.acc, amount: 50_000, pin: PIN })); ok(await a.post('/transfers', { method: 'internal', account: b.acc, amount: 49_000, pin: PIN }));
  err(await a.post('/transfers', { method: 'internal', account: b.acc, amount: 2000, pin: PIN }), 422, 'limit');
  ok(await A.compliance.post(`/customers/${a.id}/limits`, { perTx: null, daily: 500_000, reason: 'Raised for test' })); ok(await a.post('/transfers', { method: 'internal', account: b.acc, amount: 2000, pin: PIN }));
  ok(await A.super_admin.call('PUT', '/settings/levels', old));
  await Promise.all(Array.from({ length: 8 }, () => a.post('/transfers', { method: 'internal', account: b.acc, amount: 5, pin: '9182' })));
  err(await a.post('/transfers', { method: 'internal', account: b.acc, amount: 5, pin: PIN }), 423, 'pin_locked');
});
test('external payments: settle, fail with refund, signed webhooks only once', async () => {
  const a = await customer(); await fund(a, 100_000);
  const send = (account: string) => a.post('/transfers', { method: 'bank', account, institution: 'Chase', recipient: 'Jordan Lee', amount: 10_000, pin: PIN });
  const good = ok(await send('0550001234')), failing = ok(await send('0550000000')); assert.equal(good.fee, 250); assert.equal(good.status, 'pending');
  assert.equal(await wallet(a), 100_000 - 2 * 10_250);
  assert.equal(ok(await a.get('/transactions/' + good.id)).status, 'pending', 'nothing settles until the provider says so');
  for (const [t, st] of [[good, 'success'], [failing, 'failed']] as const) await report(await one(pool, 'SELECT * FROM transactions WHERE id=$1', [t.id]), st);
  assert.equal(ok(await a.get('/transactions/' + good.id)).status, 'completed'); assert.equal(ok(await a.get('/transactions/' + failing.id)).status, 'failed'); assert.equal(await wallet(a), 100_000 - 10_250);
  ok(await A.finance.post(`/transactions/${good.id}/reconcile`));
  const dep = ok(await a.post('/deposits', { method: 'bank', amount: 7000 })), ref = (await one(pool, 'SELECT provider_ref FROM transactions WHERE id=$1', [dep.id])).provider_ref;
  const hook = (raw: string, ts: string, sig: string) => fetch(url + '/api/webhooks/payments', { method: 'POST', body: raw, headers: { 'x-timestamp': ts, 'x-signature': sig } });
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
  ok(await A.super_admin.post('/business-date', { days: 100 })); const mid = ok(await c.get('/investments/' + inv.id)); assert.ok(mid.accrued_return > 0 && mid.accrued_return < 600_000);
  ok(await A.finance.post('/returns/run')); assert.equal(ok(await c.get('/investments/' + inv.id)).accrued_return, mid.accrued_return, 'rerun adds nothing');
  ok(await A.super_admin.post('/business-date', { days: 300 }));
  const pay = ok(await A.finance.get('/payouts?status=awaiting_approval')).rows.find((p: any) => p.investment_id === inv.id); assert.equal(pay.return_amount + pay.principal_amount, 5_600_000);
  err(await A.finance.post(`/payouts/${pay.id}/release`), 409); ok(await A.finance.post(`/payouts/${pay.id}/approve`)); await second(true); err(await A.finance.post(`/payouts/${pay.id}/release`), 403); await second(false);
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
  const i = ok(await invest(c, m, 100_000)); assert.equal(i.schedule.length, 12); ok(await A.super_admin.post('/business-date', { days: 35 }));
  assert.equal(ok(await c.get('/investments/' + i.id)).paid_return, 1000);
  const before = await wallet(c); ok(await c.post(`/investments/${i.id}/exit`, { pin: PIN })); assert.equal(await wallet(c), before + 98_000); err(await c.post(`/investments/${i.id}/exit`, { pin: PIN }), 409);
  const q = await publish({ requiresApproval: true, capacity: 1_000_000, maxAmount: 1_000_000 });
  const race = await Promise.all([invest(c, q, 600_000), invest(c, q, 600_000)]); assert.deepEqual(race.map(r => r.status).sort(), [201, 422]);
  const p = race.find(r => r.status === 201)!.data; assert.equal(p.status, 'pending_approval'); const w = await wallet(c);
  ok(await A.investment_manager.post(`/investments/${p.id}/decide`, { approve: false, reason: 'Not suitable' })); assert.equal(await wallet(c), w + 600_000);
  const p2 = ok(await invest(c, q, 700_000)); ok(await A.investment_manager.post(`/investments/${p2.id}/decide`, { approve: true })); assert.equal(ok(await c.get('/investments/' + p2.id)).status, 'active');
  err(await invest(await customer(false), q, 1000), 403, 'profile_incomplete'); const nk = await customer(false); ok(await kyc(nk, { ...PROFILE, phone: '2025550111' })); err(await invest(nk, q, 1000), 403, 'awaiting_approval');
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
test('an administrator resets a forgotten password by email, and staff cannot read the code', async () => {
  const email = 'forgot.me@test.example', x = new Client('/admin'); ok(await A.super_admin.post('/admins', { name: 'Forgetful', email, roleId: 'auditor', password: PW })); ok(await x.post('/login', { email, password: PW + ' ' }));
  ok(await new Client('/admin').post('/password/forgot', { email })); ok(await new Client('/admin').post('/password/forgot', { email: 'nobody@test.example' }));
  assert.doesNotMatch(ok(await A.super_admin.get('/outbox?q=' + email)).rows[0].body, /\d{6}/);
  const sent = (await pool.query('SELECT body FROM message_outbox WHERE recipient=$1 ORDER BY id DESC LIMIT 1', [email])).rows[0].body, code = sent.match(/\d{6}/)[0], n = new Client('/admin');
  err(await n.post('/password/reset', { email, code: code === '000000' ? '111111' : '000000', password: 'another-pass-8' }), 400, 'bad_code'); err(await n.post('/password/reset', { email: 'auditor@test.example', code, password: 'another-pass-8' }), 400, 'bad_code'); err(await n.post('/password/reset', { email, code, password: 'short' }), 400);
  ok(await n.post('/password/reset', { email, code, password: 'another-pass-8' })); err(await x.get('/me'), 401); err(await n.post('/password/reset', { email, code, password: 'another-pass-9' }), 400, 'bad_code');
  err(await n.post('/login', { email, password: PW }), 401, 'bad_login'); ok(await n.post('/login', { email, password: 'another-pass-8' }));
});
test('pop-up messages: to one person, to everybody, and to someone whose payment was stopped', async () => {
  const c = await customer(), other = await customer(), popup = async (x: any) => ok(await x.get('/me')).popup, h = { 'idempotency-key': crypto.randomUUID() }, one1 = { to: c.id, title: 'About your payment', message: 'Try a smaller amount.', link: '/send' };
  assert.equal(await popup(c), null); err(await c.post('/transfers', { method: 'internal', account: other.acc, amount: 5_000, pin: PIN }), 422, 'insufficient_funds');
  const stuck = async () => ok(await A.support.get('/messages')).stuck.find((r: any) => r.user_id === c.id); let s = await stuck(); assert.deepEqual([s.details.doing, s.details.code, s.details.amount, s.helped], ['send', 'insufficient_funds', 5_000, false]); assert.ok(!JSON.stringify(s.details).includes(PIN));
  ok(await A.support.post('/messages', one1, h)); ok(await A.support.post('/messages', one1, h)); const p = await popup(c); assert.deepEqual([p.title, p.body, p.link], [one1.title, one1.message, '/send']); assert.equal(await popup(other), null); assert.equal((await stuck()).helped, true);
  ok(await other.post(`/notifications/${p.id}/read`, {})); assert.equal((await popup(c)).id, p.id, 'nobody else can close it'); ok(await c.post(`/notifications/${p.id}/read`, {})); assert.equal(await popup(c), null, 'a repeated request sent it once');
  const all = { to: 'all', title: 'Good news', message: 'We open at 8am.' }; for (const w of ['support', 'compliance']) err(await A[w].post('/messages', all), 403); for (const w of ['auditor', 'finance']) err(await A[w].post('/messages', one1), 403);
  const mail = async () => (await one(pool, 'SELECT count(*)::int n FROM message_outbox')).n, n = await mail(); assert.ok(ok(await A.super_admin.post('/messages', all)).people >= 2); assert.equal(await mail(), n, 'everybody means no emails'); for (const x of [c, other]) assert.equal((await popup(x)).title, 'Good news');
  err(await A.super_admin.post('/messages', { ...one1, link: 'https://evil.test' }), 400); assert.equal(ok(await A.super_admin.get('/messages')).sent[0].details.to, 'Everybody');
});
test('approving: what is missing or wrong with each person is listed first', async () => {
  const c = await customer(false), row = async (id = c.id) => ok(await A.compliance.get('/kyc')).rows.find((r: any) => r.id === id), texts = async (id?: string) => (await row(id)).checks.map((x: any) => x.text);
  let t = await texts(); assert.ok(t.includes('Has not finished their profile')); assert.ok(t.includes('Missing: phone number, address and date of birth'), t.join('|'));
  err(await kyc(c, { ...PROFILE, dateOfBirth: new Date().toISOString().slice(0, 10) }), 400); assert.ok((await texts()).includes('Could not send their profile: You must be 18 or older'));
  ok(await kyc(c, { ...PROFILE, phone: '(202) 555-0177', dateOfBirth: '1971-03-09' })); t = await texts(); assert.ok(!t.some((x: string) => /Missing|not finished/.test(x)), t.join('|'));
  const twin = await customer(false), n = await one(pool, 'SELECT first_name, last_name FROM customer_profiles WHERE user_id=$1', [c.id]); await pool.query('UPDATE customer_profiles SET first_name=$2, last_name=$3 WHERE user_id=$1', [twin.id, n.first_name, n.last_name]);
  assert.equal((await row()).twin, null); ok(await kyc(twin, { ...PROFILE, phone: '(202) 555-0178', dateOfBirth: '1971-03-09' })); assert.equal((await row()).twin.id, twin.id); assert.ok((await texts()).includes(`May already have an account: ${n.first_name} ${n.last_name}`));
  await pool.query('UPDATE users SET email_verified_at=NULL WHERE id=$1', [c.id]); assert.ok((await texts()).includes('Email address not confirmed'));
  ok(await A.compliance.post(`/kyc/${c.id}/decide`, { approve: false, reason: 'The address is not complete.' })); const no = ok(await A.compliance.get('/kyc?status=rejected')).rows.find((r: any) => r.id === c.id); assert.ok(no.checks.some((x: any) => x.text === 'Declined before: The address is not complete.' && x.ask));
  ok(await A.compliance.post(`/kyc/${c.id}/decide`, { approve: true })); assert.deepEqual(ok(await A.compliance.get('/kyc?status=approved')).rows.find((r: any) => r.id === c.id).checks, []);
});
test('sign-up order: email, then details, then a PIN; a wrong email can be fixed only before it is confirmed', async () => {
  const c = new Client(), email = 'order@test.example'; ok(await c.post('/register', { fullName: 'Order Tester', email: 'typo@test.example', password: PW, confirmPassword: PW }));
  err(await c.post('/kyc', { ...PROFILE, phone: '(202) 555-0191' }), 403, 'confirm_email'); const old = ok(await c.post('/verify/email/send')).code;
  err(await c.post('/me/email', { email, password: 'wrong' }), 403, 'wrong_password'); err(await c.post('/me/email', { email: 'user1@test.example', password: PW }), 409, 'exists'); ok(await c.post('/me/email', { email, password: PW })); err(await c.post('/verify/email/confirm', { code: old }), 400);
  ok(await c.post('/verify/email/confirm', { code: ok(await c.post('/verify/email/send')).code })); err(await c.post('/me/email', { email: 'x@test.example', password: PW }), 409);
  ok(await c.post('/kyc', { ...PROFILE, phone: '(202) 555-0191' })); const id = ok(await c.get('/me')).user.id;
  await pool.query(`UPDATE sessions SET created_at=now()-interval '1 hour' WHERE user_id=$1`, [id]); err(await c.post('/security/pin', { pin: PIN }), 403, 'wrong_password');
  await pool.query('UPDATE sessions SET created_at=now() WHERE user_id=$1', [id]); ok(await c.post('/security/pin', { pin: PIN })); err(await c.post('/security/pin', { pin: '1379' }), 403, 'wrong_password');
});
test('bank transfers need no connected bank: the team pays them by hand, one person at a time, with the bank confirmation', async () => {
  const a = await customer(), start = 500_000; await fund(a, start); ok(await flip('bank', false));
  try {
    const send = async (amount: number) => ok(await a.post('/transfers', { method: 'bank', routing: '021000021', institution: '', account: '000123456789', recipient: 'Jordan Lee', amount, pin: PIN })), p = '/bank-transfers/', F = A.finance, B = A.super_admin;
    const t = await send(100_000), list = async (s = '') => ok(await F.get('/bank-transfers' + s)).rows.find((r: any) => r.id === t.id); assert.equal(t.status, 'pending');
    assert.deepEqual([(await list()).recipient, (await list()).bank, 'account' in await list()], ['Jordan Lee', 'Chase', false]);
    err(await A.support.post(p + t.id + '/start'), 403); err(await F.post(p + t.id + '/paid', { confirmation: 'FED123' }), 409);
    const full = ok(await F.post(p + t.id + '/start')); assert.deepEqual([full.account, full.routing, full.amount], ['000123456789', '021000021', 100_000]);
    err(await B.post(p + t.id + '/start'), 409); err(await B.post(p + t.id + '/return', { reason: 'Wrong details' }), 409); err(await B.post(p + t.id + '/paid', { confirmation: 'FED123' }), 409);
    const { returnUnconfirmed } = await import('../src/provider.ts'); await returnUnconfirmed('2999-01-01'); assert.equal(ok(await a.get('/transactions/' + t.id)).status, 'pending', 'one being paid never goes back by itself');
    err(await F.post(p + t.id + '/paid', { confirmation: 'x' }), 400); ok(await F.post(p + t.id + '/paid', { confirmation: 'FED123' })); err(await F.post(p + t.id + '/paid', { confirmation: 'FED123' }), 409); err(await F.post(p + t.id + '/return', { reason: 'Changed mind' }), 409);
    const paid = ok(await a.get('/transactions/' + t.id)); assert.deepEqual([paid.status, paid.confirmation], ['completed', 'FED123']); assert.equal(await wallet(a), start - t.amount - t.fee); assert.equal(ok(await a.get('/notifications')).rows[0].kind, 'transfer_paid'); assert.equal((await list('?status=completed')).confirmation, 'FED123');
    const x = await send(20_000); ok(await B.post(p + x.id + '/return', { reason: 'The bank refused it' })); assert.match(ok(await a.get('/transactions/' + x.id)).failureReason, /bank refused/); assert.equal(await wallet(a), start - t.amount - t.fee);
    for (const id of [t.id, x.id]) { const r = await a.get(`/transactions/${id}/receipt.pdf`); assert.equal(r.status, 200); assert.equal(r.data.match(/\/Type \/Page\b/g).length, 1); }
    const { inWords } = await import('../src/pdf.ts'); assert.equal(inWords(125_050), 'One thousand two hundred fifty dollars and 50/100'); assert.equal(inWords(100), 'One dollar and 00/100'); assert.equal(inWords(5e12), 'Fifty billion dollars and 00/100'); assert.equal((await ledgerHealth()).ok ?? true, true);
  } finally { ok(await flip('bank', true)); }
});
test('bank transfers: found by routing number or name, never called paid until confirmed, and returned if nobody confirms', async () => {
  const a = await customer(); await fund(a, 500_000); const find = async (q: string) => ok(await a.get('/banks?q=' + encodeURIComponent(q))).rows, look1 = async (n: string) => ok(await a.get('/banks/' + n));
  assert.deepEqual(await look1('021000021'), { valid: true, name: 'Chase' }); assert.equal((await look1('121000248')).name, 'Wells Fargo'); assert.equal((await look1('061000104')).name, 'Truist'); assert.deepEqual(await look1('021000022'), { valid: false, name: null });
  assert.deepEqual((await find('chas'))[0], { name: 'Chase', routing: '', askRouting: false }); assert.equal((await find('first national bank'))[0].askRouting, true); assert.deepEqual(await find('x'), []);
  const base = { method: 'bank', account: '000123456789', recipient: 'Jordan Lee', amount: 100_000, pin: PIN }, pay = (o: object) => a.post('/transfers', { ...base, ...o }), field = (r: any, f: string) => { err(r, 400); assert.ok(r.data.error.fields?.[f], f); };
  field(await pay({ routing: '021000022' }), 'routing'); field(await pay({ institution: 'First National Bank' }), 'routing'); field(await pay({ institution: 'No Such Bank' }), 'routing'); field(await pay({ routing: '021000021', recipient: '' }), 'recipient'); field(await pay({ routing: '021000021', account: '12a' }), 'account');
  const before = await wallet(a), t = ok(await pay({ routing: '021000021', institution: 'Wrong Name' })); assert.deepEqual([t.status, t.institution, t.title, t.routing], ['pending', 'Chase', 'Jordan Lee', '021000021']); const due = async (id: string) => (await one(pool, 'SELECT metadata FROM transactions WHERE id=$1', [id])).metadata.expectedBy, last = await due(t.id); assert.ok(last >= new Date(Date.now() + 8 * 86400_000).toISOString().slice(0, 10));
  assert.equal(await wallet(a), before - t.amount - t.fee); const n = ok(await a.get('/notifications')).rows[0]; assert.equal(n.kind, 'transfer_waiting'); assert.match(n.title + n.body, /Transfer initiated.*7 business days/); assert.ok(!/sent|arrived|success|\d{4}-/i.test(n.title));
  const typed = ok(await pay({ institution: 'chase', amount: 50_000 })); assert.equal(typed.institution, 'Chase');
  const { returnUnconfirmed } = await import('../src/provider.ts'); await returnUnconfirmed(last); assert.equal(ok(await a.get('/transactions/' + t.id)).status, 'pending', 'the last day itself still counts');
  await report(await one(pool, 'SELECT * FROM transactions WHERE id=$1', [typed.id]), 'success'); await returnUnconfirmed('2999-01-01'); await returnUnconfirmed('2999-01-01');
  assert.equal(ok(await a.get('/transactions/' + typed.id)).status, 'completed'); const back = ok(await a.get('/transactions/' + t.id)); assert.equal(back.status, 'failed'); assert.match(back.failureReason, /could not be sent/); assert.equal(await wallet(a), before - typed.amount - typed.fee);
  const w = ok(await a.post('/withdrawals', { method: 'bank', account: '000123456789', institution: '', routing: '121000248', amount: 1_000, pin: PIN })); assert.equal(w.institution, 'Wells Fargo'); assert.ok(await due(w.id));
  const { businessDaysAfter } = await import('../src/banks.ts'); for (const [from, to] of [['2026-12-28', '2027-01-07'], ['2026-11-20', '2026-12-02'], ['2026-07-01', '2026-07-10'], ['2026-05-20', '2026-06-01']]) assert.equal(businessDaysAfter(new Date(from + 'T12:00:00Z'), 7), to, from);
});
test('every admin list and report responds, in every format', async () => {
  for (const p of ['/overview', '/customers?q=user', '/kyc', '/treasury', '/transactions?type=transfer&external=1', '/fraud', '/products', '/categories', '/investments?q=user', '/payouts?status=overdue', '/returns/summary', '/returns/calendar', '/settings', '/admins', '/messages', '/audit?q=login', '/outbox', '/reports']) ok(await A.super_admin.get(p));
  for (const { id } of ok(await A.super_admin.get('/reports')).rows) { ok(await A.auditor.get('/reports/' + id)); for (const f of ['csv', 'pdf']) { const r = await A.auditor.get(`/reports/${id}?format=${f}`); assert.equal(r.status, 200); } }
  err(await A.super_admin.get('/reports/constructor'), 404); err(await A.support.get('/reports'), 403);
  const s = ok(await A.super_admin.get('/settings')).settings.support; ok(await A.super_admin.call('PUT', '/settings/support', { ...s, hours: 'Always', email: 'new@help.test' })); assert.equal(ok(await new Client().get('/config')).support.hours, 'Always'); assert.equal((await look()).support.email, 'new@help.test', 'emails use it too');
  err(await A.super_admin.call('PUT', '/settings/branding', { primary: 'red' }), 400);
  ok(await A.super_admin.call('PUT', '/settings/maintenance', { enabled: true, message: 'Back soon' })); err(await new Client().post('/login', {}), 503); ok(await A.super_admin.get('/overview')); ok(await A.super_admin.call('PUT', '/settings/maintenance', { enabled: false, message: '' }));
});

const JPEG = (extra = '') => Buffer.from('ffd8' + extra + 'ffc0000b080001000101011100' + 'ffda0008010100003f00' + '7f' + 'ffd9', 'hex').toString('base64');
const deliverPush = (await import('../src/push.ts')).deliverPush;
test('people can be found by name, and only by exact details once hidden', async () => {
  const a = await customer(), b = await customer(), fresh = await customer(false); const me = ok(await b.get('/me')).user, find = async (q: string) => ok(await a.get('/people/search?q=' + encodeURIComponent(q))).rows;
  const hit = (await find(me.firstName.toLowerCase())).find((x: any) => x.id === b.id);
  assert.deepEqual(Object.keys(hit).filter(k => !['exact', 'discoverable'].includes(k)).sort(), ['id', 'name', 'photo', 'tail', 'verified'], 'no email, phone or full account number'); assert.equal(hit.tail, b.acc.slice(-4));
  assert.ok(!(await find('Tester')).some((x: any) => x.id === a.id), 'never yourself'); assert.equal((await find('%%')).length, 0); err(await a.get('/people/search?q=a'), 400); err(await fresh.get('/people/search?q=user'), 403, 'profile_incomplete');
  ok(await b.post('/me/discoverable', { on: false })); assert.ok(!(await find(me.firstName)).some((x: any) => x.id === b.id)); for (const q of [b.email, b.acc.toLowerCase(), me.phone]) assert.equal((await find(q))[0].id, b.id, q);
});
test('sending to a chosen person moves the money and tells both sides', async () => {
  const a = await customer(), b = await customer(); await fund(a, 50_000);
  const key = crypto.randomUUID(), body = { method: 'internal', to: b.id, amount: 12_500, pin: PIN, note: 'Lunch' }, t = ok(await a.post('/transfers', body, { 'idempotency-key': key }));
  assert.equal(t.balance, 37_500); assert.equal(await wallet(a), 37_500); assert.equal(await wallet(b), 12_500); assert.equal(t.person.id, b.id);
  assert.equal(ok(await a.post('/transfers', body, { 'idempotency-key': key })).id, t.id); assert.equal(await wallet(a), 37_500, 'a repeated request pays once');
  const na = ok(await a.get('/notifications')).rows[0], nb = ok(await b.get('/notifications')).rows[0]; assert.ok((await one(pool, `SELECT meta FROM message_outbox WHERE subject LIKE 'You sent%' ORDER BY id DESC LIMIT 1`)).meta.rows.some((r: any) => r[1] === '$375.00')); assert.match(nb.title, /sent you \$125\.00/); assert.equal(ok(await b.get('/me')).unread > 0, true);
  const mail = await many(pool, `SELECT recipient FROM message_outbox WHERE channel='email' AND meta::text LIKE '%' || $1 || '%'`, [t.reference]); assert.deepEqual(mail.map(m => m.recipient).sort(), [a.email, b.email].sort());
  assert.equal(ok(await a.get('/people')).recent[0].id, b.id); assert.equal(ok(await b.get('/people')).recent[0].id, a.id); assert.equal(ok(await b.get('/transactions/' + t.id)).person.id, a.id);
  err(await a.post('/transfers', { ...body, to: a.id }, { 'idempotency-key': crypto.randomUUID() }), 400); err(await a.post('/transfers', { ...body, to: undefined }, { 'idempotency-key': crypto.randomUUID() }), 400);
});
test('profile pictures lose their metadata and bad files are refused', async () => {
  const a = await customer(false), exif = 'ffe1000a' + Buffer.from('GPS-HERE').toString('hex');
  const { photo } = ok(await a.post('/me/photo', { data: JPEG(exif) })); const id = photo.split('/').pop(), m = await one(pool, 'SELECT * FROM media WHERE id=$1', [id]);
  assert.equal(m.mime, 'image/jpeg'); assert.ok(!m.data.includes('GPS-HERE')); assert.equal(m.data.toString('base64'), JPEG()); assert.equal(ok(await a.get('/me')).user.photo, photo);
  for (const bad of ['', Buffer.from('<svg onload=alert(1)>').toString('base64'), JPEG().slice(0, 12), Buffer.from('ffd8ffe0ffff', 'hex').toString('base64')]) err(await a.post('/me/photo', { data: bad }), 400);
  ok(await a.post('/me/photo', { data: JPEG() })); assert.ok(!await one(pool, 'SELECT 1 FROM media WHERE id=$1', [id]), 'the old picture is deleted');
  ok(await A.compliance.post(`/customers/${a.id}/actions`, { action: 'remove_photo', reason: 'Not suitable' })); assert.equal(ok(await a.get('/me')).user.photo, null);
});
test('limits set by staff hold for one account and for everybody', async () => {
  const a = await customer(), b = await customer(), lim = (x: object) => A.compliance.post(`/customers/${a.id}/limits`, { perTx: null, daily: null, reason: 'Testing limits', ...x }); await fund(a, 1_000_000);
  const send = (amount: number, to = b.id, from = a) => from.post('/transfers', { method: 'internal', to, amount, pin: PIN }, { 'idempotency-key': crypto.randomUUID() }), out = (amount: number) => a.post('/withdrawals', { method: 'bank', account: '1234567' + amount, institution: 'Chase', amount, pin: PIN }, { 'idempotency-key': crypto.randomUUID() });
  ok(await lim({ sendsPerDay: 2, withdrawTx: 5_000, withdrawDaily: 8_000 })); ok(await send(1_000)); ok(await send(1_100)); assert.match((await send(1_200)).data.error.message, /You can send 2 times/);
  assert.match((await out(5_001)).data.error.message, /one withdrawal is \$50\.00/); ok(await out(5_000)); assert.match((await out(4_000)).data.error.message, /24-hour withdrawal limit/);
  ok(await lim({})); assert.equal(ok(await a.get('/me')).limits.sendsPerDay, 2, 'a limit left out of the request is kept'); ok(await lim({ sendsPerDay: null, withdrawTx: null, withdrawDaily: null }));
  // The most an account can hold covers transfers, deposits and staff credits, and leaves nothing half done.
  ok(await A.compliance.post(`/customers/${b.id}/limits`, { perTx: null, daily: null, maxBalance: 10_000, reason: 'Small account' })); const before = [await wallet(a), await wallet(b)];
  err(await send(9_000), 409, 'balance_limit'); assert.deepEqual([await wallet(a), await wallet(b)], before); err(await b.post('/deposits', { method: 'bank', amount: 9_000 }, { 'idempotency-key': crypto.randomUUID() }), 409, 'balance_limit'); err(await A.finance.post('/treasury/move', { userId: b.id, direction: 'credit', amount: 9_000, reason: 'Too much' }), 409, 'balance_limit'); assert.equal(await wallet(b), before[1]); ok(await send(7_900));
  const levels = ok(await A.super_admin.get('/settings')).settings.levels; ok(await A.super_admin.call('PUT', '/settings/levels', levels.map((l: any) => ({ ...l, withdrawTx: 2_000 })))); assert.match((await out(2_001)).data.error.message, /one withdrawal is \$20\.00/); ok(await A.super_admin.call('PUT', '/settings/levels', levels));
  err(await A.support.post(`/customers/${a.id}/limits`, { perTx: 1, daily: 1, reason: 'Not allowed' }), 403);
});
test('staff can switch features off, secure an account and leave notes', async () => {
  const a = await customer(), b = await customer(); await fund(a, 100_000); const c = (id: string, off: string[]) => A.compliance.post(`/customers/${id}/controls`, { off, reason: 'Testing switches' }), key = () => ({ 'idempotency-key': crypto.randomUUID() });
  const send = () => a.post('/transfers', { method: 'internal', to: b.id, amount: 1_000, pin: PIN }, key());
  ok(await c(a.id, ['send', 'withdraw', 'deposit', 'invest'])); err(await send(), 403, 'restricted'); err(await a.post('/withdrawals', { method: 'bank', account: '1234567', institution: 'Chase', amount: 1_000, pin: PIN }, key()), 403, 'restricted'); err(await a.post('/deposits', { method: 'bank', amount: 1_000 }, key()), 403, 'restricted');
  err(await a.post('/investments', { productId: crypto.randomUUID(), versionId: crypto.randomUUID(), amount: 1_000, acceptTerms: true, pin: PIN }, key()), 403, 'restricted');
  ok(await c(a.id, [])); ok(await c(b.id, ['receive'])); err(await send(), 409, 'cannot_receive'); ok(await c(b.id, [])); ok(await send()); err(await c(b.id, []), 409);
  const act = (action: string) => A.compliance.post(`/customers/${a.id}/actions`, { action, reason: 'Testing actions' });
  ok(await act('reset_pin')); err(await send(), 409, 'pin_missing'); ok(await act('recheck_id')); err(await send(), 403, 'profile_incomplete'); ok(await act('sign_out')); err(await a.get('/me'), 401);
  ok(await A.compliance.post(`/customers/${a.id}/notes`, { body: 'Called on Monday' })); ok(await A.compliance.post('/messages', { to: a.id, title: 'Hello there', message: 'Please check your profile.' }));
  const taken = (await one(pool, 'SELECT email FROM users WHERE id=$1', [b.id])).email, edit = (email: string) => A.compliance.call('PATCH', '/customers/' + a.id, { fullName: 'New Name', email, phone: null, reason: 'Asked by phone' }); err(await edit(taken), 409, 'exists'); ok(await edit('new-address@test.example'));
  const d = ok(await A.compliance.get('/customers/' + a.id)); assert.equal(d.notes[0].body, 'Called on Monday'); assert.equal(d.customer.email_verified_at, null); assert.ok(['customer.reset_pin', 'customer.details_changed', 'message.sent'].every(x => d.activity.some((l: any) => l.action === x)));
  for (const r of ['support', 'auditor']) err(await A[r].post(`/customers/${a.id}/actions`, { action: 'sign_out', reason: 'Not allowed' }), 403);
});
test('a sub super administrator runs the platform but cannot touch the top roles', async () => {
  const add = (who: Client, email: string, roleId: string) => who.post('/admins', { name: 'New Person', email, roleId, password: PW });
  const sub = ok(await add(A.super_admin, 'sub@test.example', 'sub_super_admin')), S = new Client('/admin'); ok(await S.post('/login', { email: 'sub@test.example', password: PW }));
  ok(await S.get('/settings')); const helper = ok(await add(S, 'helper@test.example', 'support')); err(await add(S, 'x1@test.example', 'super_admin'), 403); err(await add(S, 'x2@test.example', 'sub_super_admin'), 403);
  const boss = await one(pool, `SELECT id FROM admin_users WHERE role_id='super_admin'`), patch = (w: Client, id: string, x: object) => w.call('PATCH', '/admins/' + id, { roleId: 'support', status: 'active', ...x });
  err(await patch(S, boss.id, { status: 'disabled' }), 403); err(await patch(S, helper.id, { roleId: 'super_admin' }), 403); err(await patch(S, sub.id, { roleId: 'super_admin' }), 403); ok(await patch(S, helper.id, { password: 'another-pass-22' }));
  const H = new Client('/admin'); err(await H.post('/login', { email: 'helper@test.example', password: PW }), 401); ok(await H.post('/login', { email: 'helper@test.example', password: 'another-pass-22' })); ok(await patch(A.super_admin, sub.id, { status: 'disabled' })); err(await S.get('/settings'), 401);
});
test('phone notifications go only to real push services and dead ones are dropped', async () => {
  const a = await customer(), sub = (endpoint: string, who = a) => who.post('/push/subscribe', { endpoint, keys: { p256dh: 'BPabc_123', auth: 'xyz_456' } }), good = 'https://fcm.googleapis.com/fcm/send/abc';
  assert.ok(ok(await a.get('/push/key')).key.length > 80); for (const bad of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.evil.test/x', 'https://evilpush.apple.com.test/', 'https://fcm.googleapis.com:8443/x']) err(await sub(bad), 400);
  ok(await sub(good)); await fund(a, 5_000); const sent: any[] = []; await deliverPush(async (s, body) => { sent.push([s.endpoint, JSON.parse(body)]); }); assert.equal(sent.length, 1); assert.equal(sent[0][0], good); await deliverPush(async () => { throw new Error('sent twice'); });
  const b = await customer(); ok(await sub(good, b)); await fund(a, 5_000); await deliverPush(async () => { throw new Error('went to the previous owner of this phone'); });
  await fund(b, 5_000); await deliverPush(async () => { throw Object.assign(new Error('gone'), { statusCode: 410 }); }); assert.ok(!await one(pool, 'SELECT 1 FROM push_subscriptions WHERE endpoint=$1', [good]));
});
test('super and sub super administrators add funds with just an amount, once per request, on the record', async () => {
  const bal = async () => ok(await A.super_admin.get('/treasury')).balance, before = await bal(), h = { 'idempotency-key': crypto.randomUUID() }, body = { amount: 10_000_000_000 };
  assert.equal(ok(await A.super_admin.post('/treasury/topup', body, h)).balance, before + body.amount); ok(await A.super_admin.post('/treasury/topup', body, h)); assert.equal(await bal(), before + body.amount);
  for (const w of ['finance', 'auditor']) err(await A[w].post('/treasury/topup', body), 403); const S = new Client('/admin'); await pool.query(`INSERT INTO admin_users(email,name,role_id,password_hash) VALUES ('sub2@test.example','Sub','sub_super_admin',$1)`, [await hashSecret(PW)]); ok(await S.post('/login', { email: 'sub2@test.example', password: PW })); assert.equal(ok(await S.post('/treasury/topup', body)).balance, before + 2 * body.amount);
  for (const amount of [0, -5, 1.5, 'x']) err(await S.post('/treasury/topup', { amount }), 400); assert.ok(ok(await A.super_admin.get('/audit?q=topped')).rows.length); assert.ok((await ledgerHealth()).ok);
});
test('switches: each turns on and off freely, by the right people, and is recorded', async () => {
  const start = ok(await A.super_admin.get('/access')); assert.deepEqual(start.on, { demo: true, invite: false, bank: true, phone: true, address: true, dateOfBirth: true, ssn: false, idDocument: false }); assert.match(start.code, /^\w{8}$/); assert.equal(ok(await A.auditor.get('/access')).code, null);
  err(await A.finance.post('/access', { key: 'demo', on: false }), 403); err(await A.auditor.post('/access', { key: 'bank', on: false }), 403); err(await flip('code', true), 400); err(await A.super_admin.call('PUT', '/settings/access', { demo: false }), 404);
  for (const k of Object.keys(start.on)) { const was = start.on[k]; ok(await flip(k, !was)); assert.equal(ok(await A.super_admin.get('/access')).on[k], !was, k); if (k === 'demo') { err(await A.super_admin.post('/treasury/topup', { amount: 100 }), 409, 'demo_off'); err(await A.super_admin.post('/business-date', { days: 1 }), 409, 'demo_off'); } ok(await flip(k, was)); }
  const five = ['phone', 'address', 'dateOfBirth', 'ssn', 'idDocument'], now = async () => ok(await A.super_admin.get('/access')).on; err(await A.auditor.post('/access', { key: 'everything', on: true }), 403);
  for (const on of [true, false]) { ok(await flip('everything', on)); const x = await now(); assert.ok(five.every(k => x[k] === on)); assert.equal(x.bank, start.on.bank); assert.equal(x.demo, start.on.demo); }
  for (const k of five) ok(await flip(k, start.on[k]));
  assert.deepEqual(ok(await A.super_admin.get('/access')), start); assert.ok(ok(await A.super_admin.get('/audit?q=switch')).rows.length >= 18);
});
test('invite code: only asked for while it is on', async () => {
  const reg = (n: number, inviteCode?: string) => new Client().post('/register', { fullName: 'Door Tester', email: `door${n}@test.example`, password: PW, confirmPassword: PW, inviteCode }), old = ok(await A.super_admin.get('/access')).code;
  ok(await reg(0)); ok(await flip('invite', true));
  try { assert.equal(ok(await new Client().get('/config')).invite, true); const no = await reg(1); err(no, 400, 'invite_code'); assert.ok(no.data.error.fields.inviteCode); ok(await reg(1, ' ' + old.toLowerCase()));
    err(await A.auditor.post('/access/code'), 403); const { code } = ok(await A.super_admin.post('/access/code')); err(await reg(2, old), 400, 'invite_code'); ok(await reg(2, code)); } finally { ok(await flip('invite', false)); }
});
test('no bank connected: no way in or out, and nobody can add money to their own account', async () => {
  const a = await customer(), b = await customer(); await fund(a, 50_000); const dep = ok(await a.post('/deposits', { method: 'bank', amount: 7000 }));
  err(await a.post(`/deposits/${dep.id}/confirm`, { outcome: 'success' }), 404); err(await b.post(`/deposits/${dep.id}/cancel`), 404); assert.equal(await wallet(a), 50_000);
  assert.equal(ok(await a.post(`/deposits/${dep.id}/cancel`)).status, 'failed'); err(await a.post(`/deposits/${dep.id}/cancel`), 409); assert.equal(await wallet(a), 50_000);
  ok(await flip('bank', false));
  try {
    assert.deepEqual(ok(await a.get('/payment-options')).connected, { bank: false });
    for (const [method, institution] of [['bank', 'Chase']]) { const to = { method, institution, account: '1234567890', amount: 1000, pin: PIN }; for (const [p, x] of [['/deposits', { method, amount: 1000 }], ['/withdrawals', to], ] as const) err(await a.post(p, x), 409, 'not_connected'); }
    assert.equal(await wallet(a), 50_000); ok(await a.post('/transfers', { method: 'internal', to: b.id, amount: 1000, pin: PIN }));
  } finally { ok(await flip('bank', true)); }
});
test('finishing a profile asks only for what is switched on; ID and SSN stay encrypted', async () => {
  const c = await customer(false); for (const k of ['phone', 'address', 'dateOfBirth']) ok(await flip(k, false)); for (const k of ['ssn', 'idDocument']) ok(await flip(k, true));
  try {
    assert.deepEqual(ok(await c.get('/me')).ask, { phone: false, address: false, dateOfBirth: false, ssn: true, idDocument: true });
    const full = { ssn: '219-09-9999', idType: 'State ID', idFront: JPG, idBack: JPG };
    for (const [o, f] of [[{ ssn: '000-12-3456' }, 'ssn'], [{ ssn: undefined }, 'ssn'], [{ idFront: undefined }, 'idFront'], [{ idBack: '' }, 'idBack']] as const) { const r = await kyc(c, { ...full, ...o }); err(r, 400); assert.ok(r.data.error.fields[f], f); }
    err(await kyc(c, { ...full, idFront: Buffer.from('<svg onload=x>').toString('base64') }), 400); ok(await kyc(c, full));
    const raw = JSON.stringify(await many(pool, 'SELECT k.*, f.data_enc FROM kyc_records k JOIN identity_files f ON f.kyc_id=k.id WHERE k.user_id=$1', [c.id])); assert.ok(!raw.includes('219099999') && !raw.includes(JPG.slice(0, 20)));
    const seen = await A.compliance.get('/customers/' + c.id), k = ok(seen).kyc[0]; assert.equal(k.ssn_last4, '9999'); assert.ok(!JSON.stringify(seen.data).includes('ssn_enc":"')); assert.deepEqual(k.files.map((f: any) => f.side), ['front', 'back']);
    const file = `/customers/${c.id}/files/${k.files[0].id}`, img = await A.compliance.get(file); assert.equal(img.headers.get('content-type'), 'image/jpeg'); assert.equal(img.headers.get('cache-control'), 'no-store'); err(await A.support.get(file), 403); err(await c.get('/admin' + file), 401);
    assert.equal(ok(await A.compliance.post(`/customers/${c.id}/ssn`, {})).ssn, '219-09-9999'); err(await A.support.post(`/customers/${c.id}/ssn`, {}), 403); err(await c.post(`/admin/customers/${c.id}/ssn`, {}), 401); assert.ok(ok(await A.super_admin.get('/audit?q=ssn_viewed')).rows.length); assert.ok(!JSON.stringify(ok(await A.super_admin.get('/audit?q=ssn_viewed'))).includes('219-09'));
    err(await A.compliance.post(`/kyc/${c.id}/decide`, { approve: true, checked: { anything: true } }), 400); ok(await A.compliance.post(`/kyc/${c.id}/decide`, { approve: true, checked: { ssn: true, front: true, back: false } })); const after = ok(await A.compliance.get('/customers/' + c.id)).kyc[0]; assert.deepEqual(after.checked, { ssn: true, front: true, back: false }); assert.ok(after.reviewer); assert.equal(ok(await A.compliance.get('/kyc?id=' + c.id)).rows.length, 1);
    const s = ok(await A.support.get('/customers/' + c.id)).kyc[0]; assert.equal(s.ssn_last4, null); assert.deepEqual(s.files, []); assert.ok(ok(await A.super_admin.get('/audit?q=id_viewed')).rows.length);
  } finally { for (const k of ['phone', 'address', 'dateOfBirth']) ok(await flip(k, true)); for (const k of ['ssn', 'idDocument']) ok(await flip(k, false)); }
  const plain = await customer(false); ok(await kyc(plain, { ...PROFILE, phone: '202-555-0123', ssn: '219099999', idFront: JPG })); assert.equal((await one(pool, 'SELECT ssn_enc FROM kyc_records WHERE user_id=$1', [plain.id])).ssn_enc, null, 'nothing is kept when it is off');
  assert.equal(ok(await plain.get('/me')).user.phone, '+12025550123'); const dup = await customer(false), r = await kyc(dup, { ...PROFILE, phone: '+1 (202) 555-0123' }); err(r, 409, 'exists'); assert.ok(r.data.error.fields.phone);
});
test('support: a message reaches staff, and the answer reaches the customer', async () => {
  const c = await customer(), other = await customer(); err(await c.post('/support', { topic: 'A payment', message: 'short' }), 400); ok(await c.post('/support', { topic: 'A payment', message: 'My payment has not arrived yet.' }));
  err(await A.auditor.get('/support'), 403); const m = ok(await A.support.get('/support')).rows.find((r: any) => r.user_id === c.id); assert.equal(m.body, 'My payment has not arrived yet.');
  ok(await A.support.post(`/support/${m.id}/answer`, { message: 'It arrived a minute ago.' })); err(await A.support.post(`/support/${m.id}/answer`, { message: 'Again' }), 409);
  const n = ok(await c.get('/notifications')).rows[0]; assert.equal(n.kind, 'support_reply'); assert.equal(n.body, 'It arrived a minute ago.'); assert.ok(!ok(await other.get('/notifications')).rows.some((x: any) => x.kind === 'support_reply'));
});
test('a payment notice shows who, how much and the note, to both sides', async () => {
  const a = await customer(), b = await customer(); await fund(a, 10_000); ok(await a.post('/transfers', { method: 'internal', to: b.id, amount: 2_500, note: 'Lunch', pin: PIN }));
  const name = ok(await a.get('/me')).user, got = ok(await b.get('/notifications')).rows[0], sent = ok(await a.get('/notifications')).rows[0];
  assert.equal(got.title, `${name.firstName} ${name.lastName} sent you $25.00`); assert.deepEqual([got.meta.dir, got.meta.amount, got.meta.note, got.meta.personId], ['in', '$25.00', 'Lunch', a.id]); assert.deepEqual([sent.meta.dir, sent.meta.personId], ['out', b.id]);
});
test('names, support details and email wording are all set by administrators', async () => {
  const put = (k: string, v: object) => A.super_admin.call('PUT', '/settings/' + k, v), x = new Client();
  ok(await put('support', { email: 'help@test.example', phone: '', whatsapp: '(202) 555-0147', address: '', hours: 'Every day' })); assert.equal(ok(await x.get('/config')).support.whatsapp, '(202) 555-0147'); err(await put('support', { email: 'nope', phone: '', address: '', hours: '' }), 400);
  ok(await put('institutions', { bank: ['Harbour Bank'] })); const c = await customer(); assert.deepEqual(ok(await c.get('/payment-options')).institutions.bank, ['Harbour Bank']); assert.equal(ok(await c.post('/transfers/resolve', { method: 'bank', account: '12345678', institution: 'harbour bank' })).institution, 'Harbour Bank'); assert.equal(ok(await c.get('/banks?q=harbour b')).rows[0].name, 'Harbour Bank'); err(await c.post('/transfers/resolve', { method: 'bank', account: '12345678', institution: 'Unlisted Bank' }), 400); err(await c.post('/transfers/resolve', { method: 'momo', account: '0550001234', institution: 'Mobile Money' }), 400);
  err(await put('emails', { senderName: 'Bad <x@y.z>', footer: '' }), 400); ok(await put('emails', { senderName: 'Crestfield', footer: 'Hello' })); await pool.query(`DELETE FROM settings WHERE key IN ('support','institutions','emails')`);
});
test('sample people never appear in search or suggestions', async () => {
  const a = await customer(), b = await customer(); await pool.query('UPDATE users SET is_demo=true WHERE id=$1', [b.id]); const p = ok(await a.get('/people')); assert.deepEqual([p.recent, p.suggested], [[], []]);
  assert.equal(ok(await a.get('/people/search?q=' + encodeURIComponent(b.email))).rows.length, 0); await pool.query('UPDATE users SET is_demo=false WHERE id=$1', [b.id]); assert.equal(ok(await a.get('/people/search?q=' + encodeURIComponent(b.email))).rows.length, 1);
});
test('asking a customer for information: they type it or upload it, encrypted, once, and only staff who may see it can', async () => {
  const c = await customer(), other = await customer(), url = `/customers/${c.id}/requests`, body = { title: 'Proof of address', reason: 'Your address did not match. Please send a bill.' };
  err(await A.support.post(url, body), 403); err(await c.post('/admin' + url, body), 401); err(await A.compliance.post(url, { ...body, title: 'Your PIN' }), 400); err(await A.compliance.post(url, { ...body, reason: 'Send us the verification code' }), 400); err(await A.compliance.post(url, { title: 'x', reason: '' }), 400);
  const { id } = ok(await A.compliance.post(url, body)); err(await A.compliance.post(url, body), 409); const me = ok(await c.get('/me')); assert.deepEqual(me.requests, [{ id, title: body.title }]); assert.equal(me.popup.link, '/requests/' + id);
  const mail = await one(pool, `SELECT subject, body FROM message_outbox WHERE channel='email' ORDER BY id DESC LIMIT 1`); assert.equal(mail.subject, 'We need some information from you'); assert.ok(mail.body.includes(body.reason));
  err(await other.get('/requests/' + id), 404); err(await other.post('/requests/' + id, { text: 'hi' }), 409); err(await c.post('/requests/' + id, { text: '  ' }), 400); err(await c.post('/requests/' + id, { file: { kind: 'pdf', data: Buffer.from('<script>').toString('base64') } }), 400); err(await c.post('/requests/' + id, { file: { kind: 'jpg', data: Buffer.from('<svg>').toString('base64') } }), 400);
  ok(await c.post('/requests/' + id, { text: 'My answer 12 Elm', file: { kind: 'jpg', data: JPG } })); err(await c.post('/requests/' + id, { text: 'again' }), 409); const raw = JSON.stringify(await one(pool, 'SELECT * FROM info_requests WHERE id=$1', [id])); assert.ok(!raw.includes('12 Elm') && !raw.includes(JPG.slice(0, 20)));
  assert.deepEqual([ok(await c.get('/me')).requests, ok(await c.get('/me')).popup], [[], null]); assert.ok(ok(await A.compliance.get('/me')).waiting.info >= 1); assert.equal(ok(await A.support.get('/me')).waiting.info, 0);
  err(await A.support.get('/requests/' + id), 403); err(await A.support.get('/requests'), 403); assert.equal(ok(await A.compliance.get('/requests/' + id)).answer, 'My answer 12 Elm'); assert.ok(!JSON.stringify(ok(await A.compliance.get('/requests'))).includes('_enc')); assert.equal((await A.compliance.get(`/requests/${id}/file`)).headers.get('content-type'), 'image/jpeg'); err(await A.support.get(`/requests/${id}/file`), 403);
  const again = ok(await A.compliance.post(url, { title: body.title, reason: 'That one was blurry.', replaces: id })); assert.equal(ok(await A.compliance.get('/requests/' + id)).status, 'done'); ok(await c.post('/requests/' + again.id, { file: { kind: 'pdf', data: Buffer.from('%PDF-1.4 bill').toString('base64') } })); const pdf = await A.compliance.get(`/requests/${again.id}/file`); assert.match(pdf.headers.get('content-disposition')!, /^attachment/); ok(await A.compliance.post(`/requests/${again.id}/close`, { status: 'done' })); err(await A.compliance.post(`/requests/${again.id}/close`, { status: 'done' }), 409);
  const third = ok(await A.compliance.post(url, body)); ok(await A.compliance.post(`/requests/${third.id}/close`, { status: 'cancelled' })); assert.equal(ok(await c.get('/me')).popup, null); err(await c.post('/requests/' + third.id, { text: 'late' }), 409);
});
