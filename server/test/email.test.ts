process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgres://crestfield:crestfield@localhost:5432/crestfield_test';
process.env.RESEND_API_KEY = 'placeholder-never-sent'; process.env.EMAIL_FROM = 'Crestfield demo <demo@crestfield.example>';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
const { pool, one, many, tx } = await import('../src/db.ts');
await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
await (await import('../src/migrate.ts')).migrate(); await (await import('../src/baseline.ts')).baseline();
const { deliverEmails, html } = await import('../src/email.ts');
const { notify } = await import('../src/notify.ts');
const { signUp } = await import('../src/auth.ts');
const server = (await import('../src/app.ts')).createApp().listen(0); await new Promise(r => server.once('listening', r));
const url = `http://localhost:${(server.address() as any).port}/api`; after(async () => { server.close(); await pool.end(); });
const post = (path: string, body: unknown, cookie = '') => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'crestfield', cookie }, body: JSON.stringify(body) });
const person = (email: string, fullName = 'Esi Walker') => ({ fullName, email, phone: '+0' + Math.floor(1e10 + Math.random() * 8e10), password: 'made-up-pass-1', confirmPassword: 'made-up-pass-1' });
let sent: any[] = []; const good = async (m: any) => { sent.push(m); return { ok: true }; };

test('sign-up, code and transfer emails are sent; codes stay private', async () => {
  const r = await post('/register', person('delivered+a@resend.dev')); assert.ok(r.ok, await r.clone().text());
  const cookie = r.headers.getSetCookie()[0].split(';')[0], u = await one(pool, `SELECT * FROM users WHERE email='delivered+a@resend.dev'`);
  await notify(pool, u.id, 'transfer_received', { from: 'Ama M.', amount: '$5.00', balance: '$9.00', ref: 'X' });
  assert.equal((await one(pool, `SELECT status FROM message_outbox WHERE body LIKE '$5.00 from Ama M.%' AND channel='email'`)).status, 'held_demo', 'unverified address gets no transfer mail');
  const s = await (await post('/verify/email/send', {}, cookie)).json(); assert.deepEqual(s, { sent: true });
  await pool.query(`UPDATE users SET phone='0244000111' WHERE id=$1`, [u.id]); assert.match((await (await post('/verify/phone/send', {}, cookie)).json()).demoCode, /^\d{6}$/);
  await deliverEmails(good); assert.equal(sent.length, 2); assert.match(sent[0].subject, /Welcome, Esi/); assert.match(sent[0].body, /Test mode: no real money/);
  const code = sent[1].body.match(/\d{6}/)[0]; assert.ok(!(await one(pool, 'SELECT body FROM message_outbox WHERE id=$1', [sent[1].id])).body.includes(code));
  assert.ok((await post('/verify/email/confirm', { code }, cookie)).ok);
  await notify(pool, u.id, 'transfer_sent', { to: 'Ama M.', amount: '$5.00', balance: '$9.00', ref: 'X' }); await notify(pool, u.id, 'maturity_soon', { product: 'P', date: 'D' });
  sent = []; await deliverEmails(good); assert.deepEqual(sent.map(m => m.subject), ['[Crestfield] You sent $5.00']); assert.match(sent[0].body, /^\$5\.00 was sent to Ama M\. Your balance is now \$9\.00\. Ref X\./); await deliverEmails(good); assert.equal(sent.length, 1);
});
test('reserved addresses are never mailed', async () => {
  assert.ok((await post('/register', person('b@demo.example'))).ok); assert.deepEqual((await many(pool, `SELECT DISTINCT status FROM message_outbox WHERE recipient='b@demo.example'`)).map(r => r.status), ['held_demo']);
});
test('temporary failures retry, permanent ones stop, old codes are dropped', async () => {
  const add = (secret: boolean, age = 0) => one(pool, `INSERT INTO message_outbox(channel,recipient,subject,body,status,secret,created_at) VALUES ('email','delivered@resend.dev','s','123456','queued',$1,now()-make_interval(mins=>$2)) RETURNING id`, [secret, age]);
  const get = (id: string) => one(pool, 'SELECT * FROM message_outbox WHERE id=$1', [id]);
  const a = await add(false); await deliverEmails(async () => { throw new Error('down'); }); let x = await get(a.id); assert.equal(x.status, 'queued'); assert.ok(x.next_attempt_at > new Date());
  sent = []; await deliverEmails(good); assert.equal(sent.length, 0, 'waits before retrying');
  for (let i = 0; i < 5; i++) { await pool.query('UPDATE message_outbox SET next_attempt_at=now() WHERE id=$1', [a.id]); await deliverEmails(async () => ({ ok: false, retry: true })); } assert.equal((await get(a.id)).status, 'failed');
  const b = await add(true); await deliverEmails(async () => ({ ok: false, error: 'Domain is not verified' })); x = await get(b.id); assert.equal(x.status, 'failed'); assert.ok(!x.body.includes('123456'));
  const c = await add(true, 16); sent = []; await deliverEmails(good); assert.equal(sent.length, 0); assert.equal((await get(c.id)).status, 'failed');
});
test('names cannot carry links, and mail content is escaped', () => {
  for (const n of ['evil.com', 'http://x', 'a@b', '<b>']) assert.ok(!signUp.safeParse(person('a@b.co', n + ' Walker')).success, n);
  for (const n of ['Zoë', "O'Brien", 'Mary-Jane', 'J. R.', '李']) assert.ok(signUp.safeParse(person('a@b.co', n + ' Walker')).success, n);
  assert.ok(!html({ subject: '<img>', body: '<script>' }).match(/<img>|<script>/));
});
