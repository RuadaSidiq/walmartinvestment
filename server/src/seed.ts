// Demo data. Fails if the database already has administrators, so it can never overwrite anything.
import { writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { migrate } from './migrate.ts';
import { baseline } from './baseline.ts';
import { many, one, pool, tx, type Tx } from './db.ts';
import { hashSecret, encrypt, refCode } from './crypto.ts';
import { createCustomer } from './auth.ts';
import { publishProduct, saveProduct } from './admin.ts';
import { createInvestment, PRODUCT } from './invest.ts';
import { ACC, insertTx, poolCode, post, walletCode } from './ledger.ts';
import { runReturns } from './returns.ts';
import { addDays, isoDay } from './calc.ts';
import { isProd } from './config.ts';

await migrate(); await baseline();
if (await one(pool, 'SELECT 1 FROM admin_users')) { console.error('Already seeded.'); process.exit(1); }
const adminPw = process.env.SEED_ADMIN_PASSWORD || (isProd ? '' : randomBytes(9).toString('base64url') + '7a');
if (adminPw.length < 10) { console.error('Set SEED_ADMIN_PASSWORD (10+ characters).'); process.exit(1); }
const customerPw = randomBytes(9).toString('base64url') + '7a', pin = '2580';
const out: string[] = ['Crestfield demo credentials. Local only, never commit.', '', `Admin password (all roles): ${adminPw}`];
const admins: Record<string, string> = {};
for (const [role, name] of [['super_admin', 'Super Admin'], ['finance', 'Finance Admin'], ['investment_manager', 'Investment Manager'], ['support', 'Support Agent'], ['compliance', 'Compliance Officer'], ['auditor', 'Auditor']]) {
  const email = `${role.replace('_', '.')}@crestfield.example`;
  admins[role] = (await one(pool, 'INSERT INTO admin_users(email,name,password_hash,role_id) VALUES ($1,$2,$3,$4) RETURNING id', [email, name, await hashSecret(adminPw), role])).id;
  out.push(`  ${email}  (${name})`);
}
const cat: Record<string, string> = {};
for (const [n, d] of [['Savings plans', 'Fixed terms with a set schedule'], ['Agriculture', 'Crop and equipment projects'], ['Property', 'Rental and building projects'], ['Energy', 'Solar and storage projects'], ['Small business', 'Working capital for local firms']])
  cat[n] = (await one(pool, 'INSERT INTO investment_categories(name,description) VALUES ($1,$2) RETURNING id', [n, d])).id;
const terms = 'This is a demonstration product and no real money is invested.\n\n1. Projected returns are illustrations and are not guaranteed. You could receive less than projected.\n2. Payouts are made only from returns that have been funded for this product.\n3. The terms you accept are fixed for your investment, even if the product changes later.\n4. Early withdrawal is only possible where stated, may carry a fee and gives up returns that have not been paid.';
const base = { imageId: null, startDate: null, maturityDate: null, fixedReturn: 0, durationUnit: 'months' as const, earlyExitAllowed: true, earlyExitMinDays: 30, earlyExitFeeBps: 200, terms, requiresApproval: false, autoPayout: false };
const defs: any[] = [
  { ...base, categoryId: cat['Savings plans'], name: 'Steady 12', description: 'A twelve-month fixed term with simple annual interest, paid with your principal at maturity.', productType: 'fixed_term', minAmount: 10_000, maxAmount: 3_000_000, capacity: 5_000_000, method: 'simple', rateBps: 1200, durationValue: 12, frequency: 'maturity', risk: 'low' },
  { ...base, categoryId: cat['Savings plans'], name: 'Monthly Income Plan', description: 'Projected returns arrive in your wallet each month for a year. Your principal comes back at the end.', productType: 'monthly_plan', minAmount: 50_000, maxAmount: 3_000_000, capacity: 4_000_000, method: 'simple', rateBps: 960, durationValue: 12, frequency: 'monthly', risk: 'low', autoPayout: true },
  { ...base, categoryId: cat['Agriculture'], name: 'Harvest Season Note', description: 'A 90-day note that models seed and fertiliser finance for one growing season.', productType: 'short_term', minAmount: 20_000, maxAmount: 1_000_000, capacity: 1_500_000, method: 'percentage', rateBps: 350, durationValue: 90, durationUnit: 'days', frequency: 'maturity', risk: 'moderate', earlyExitAllowed: false, earlyExitMinDays: 0, earlyExitFeeBps: 0 },
  { ...base, categoryId: cat['Property'], name: 'Courtyard Homes', description: 'Models a rental housing build with returns each quarter over two years. Applications are reviewed.', productType: 'project', minAmount: 100_000, maxAmount: 5_000_000, capacity: 12_000_000, method: 'simple', rateBps: 1350, durationValue: 24, frequency: 'quarterly', risk: 'high', requiresApproval: true, earlyExitMinDays: 180, earlyExitFeeBps: 500 },
  { ...base, categoryId: cat['Energy'], name: 'Rooftop Solar Growth', description: 'A five-year term where projected returns compound monthly and are paid at maturity.', productType: 'long_term', minAmount: 50_000, maxAmount: 3_000_000, capacity: 6_000_000, method: 'compound', rateBps: 1050, durationValue: 60, frequency: 'maturity', risk: 'moderate', earlyExitMinDays: 365, earlyExitFeeBps: 400 },
  { ...base, categoryId: cat['Small business'], name: 'Market Traders Fund', description: 'Models short working-capital loans to traders for six months.', productType: 'short_term', minAmount: 10_000, maxAmount: 500_000, capacity: 1_200_000, method: 'percentage', rateBps: 480, durationValue: 6, frequency: 'quarterly', risk: 'high' },
];
const products: Record<string, string> = {};
for (const d of defs) await tx(async c => { const { productId } = await saveProduct(c, d, admins.investment_manager); await publishProduct(c, productId, false); products[d.name] = productId; });
await tx(c => saveProduct(c, { ...defs[0], name: 'Steady 24 (draft)', durationValue: 24, rateBps: 1300 }, admins.investment_manager));

// Append-only triggers are lifted for this one statement so demo history can carry past dates.
async function backdate(c: Tx, days: number, sinceJournal: number) {
  await c.query(`UPDATE ledger_journals SET created_at=now()-make_interval(days=>$1) WHERE id>$2`, [days, sinceJournal]);
}
const lastJournal = async (c: Tx) => (await one(c, 'SELECT coalesce(max(id),0) n FROM ledger_journals')).n;
await pool.query('ALTER TABLE ledger_journals DISABLE TRIGGER journals_ro');
const today = isoDay(Date.now());
const people = [['Ama', 'Mensah', 2], ['Kofi', 'Boateng', 2], ['Lena', 'Fischer', 2], ['Tunde', 'Adeyemi', 2], ['Grace', 'Osei', 2], ['Marcus', 'Reid', 1], ['Priya', 'Nair', 1], ['Yaw', 'Darko', 0]] as const;
const users: any[] = [];
for (const [i, [firstName, lastName, level]] of people.entries()) {
  const joined = 28 - i * 3;
  users.push(await tx(async c => {
    const u = await createCustomer(c, { firstName, lastName, email: `${firstName.toLowerCase()}@demo.crestfield.example`, phone: `+0005550${100 + i}`, password: customerPw }, true);
    await c.query(`UPDATE users SET pin_hash=$2, created_at=now()-make_interval(days=>$3), email_verified_at=CASE WHEN $4>0 THEN now() END, phone_verified_at=CASE WHEN $4>0 THEN now() END WHERE id=$1`, [u.id, await hashSecret(pin), joined, level]);
    await c.query(`UPDATE customer_profiles SET photo=$3, date_of_birth=CASE WHEN $2='none' THEN NULL ELSE date '1990-01-01' END, address=CASE WHEN $2='none' THEN NULL ELSE '1 Demo Street, Demo City' END, country=CASE WHEN $2='none' THEN NULL ELSE 'Demoland' END, kyc_status=$2 WHERE user_id=$1`, [u.id, level === 2 ? 'approved' : level === 1 ? 'pending' : 'none', `/people/${firstName.toLowerCase()}.svg`]);
    if (level) await c.query(`INSERT INTO kyc_records(user_id,document_type,document_number_enc,status,reviewed_by,reviewed_at,test_ssn_last4) VALUES ($1,'National ID',$2,$3,$4,$5,'1234')`, [u.id, encrypt('TEST-' + refCode(8)), level === 2 ? 'approved' : 'pending', level === 2 ? admins.compliance : null, level === 2 ? new Date() : null]);
    return { ...u, first_name: firstName, last_name: lastName, joined, level };
  }));
}
// Everything is queued, then run oldest first, so each account's ledger reads in date order.
const queue: [number, () => Promise<unknown>][] = [];
function money(days: number, fn: (c: Tx) => Promise<any>) {
  queue.push([days, () => tx(async c => { const j = await lastJournal(c), t = await fn(c); await backdate(c, days, j); await c.query('UPDATE transactions SET created_at=now()-make_interval(days=>$2), completed_at=now()-make_interval(days=>$2) WHERE id=$1', [t.id, days]); })]);
}
for (const [i, u] of users.entries()) if (u.level) {
  const w = walletCode(u.id);
  money(u.joined - 1, async c => { const amt = (i + 3) * 400_000; const t = await insertTx(c, { type: 'treasury_credit', kind: 'ADJ', status: 'completed', userId: u.id, amount: amt, admin: admins.finance, description: 'Demo funds from the platform', metadata: { note: 'Demo starting funds' } }); await post(c, t.id, 'Demo funds sent', [[ACC.treasury, 'D', amt], [w, 'C', amt]]); return t; });
  for (let k = u.joined - 2; k > 0; k -= 4) money(k, async c => { const amt = 15_000 + ((k * 7919 + i * 104729) % 90) * 1000; const t = await insertTx(c, { type: 'deposit', kind: 'DEP', status: 'completed', userId: u.id, amount: amt, description: 'Mobile money deposit', provider: 'sandbox' });
    await post(c, t.id, 'Deposit settled', [[ACC.cash, 'D', amt], [w, 'C', amt]]);
    await c.query('INSERT INTO payment_events(id,provider,payload) VALUES ($1,$2,$3)', ['evt_' + refCode(16), 'sandbox', JSON.stringify({ providerRef: t.provider_ref, status: 'success', amount: amt })]); return t; });
  for (let k = u.joined - 3; k > 0; k -= 5) { const to = users[(i + k) % 5 === i ? (i + 1) % 5 : (i + k) % 5]; if (to.joined <= k || to.id === u.id) continue;
    money(k, async c => { const amt = 5_000 + ((k * 31 + i * 17) % 40) * 500; const t = await insertTx(c, { type: 'transfer_internal', kind: 'TRF', status: 'completed', userId: u.id, counterparty: to.id, amount: amt, description: 'Transfer', metadata: { account: (await one(c, 'SELECT account_number FROM customer_profiles WHERE user_id=$1', [to.id])).account_number, accountName: `${to.first_name} ${to.last_name[0]}.`, senderName: `${u.first_name} ${u.last_name}` } }); await post(c, t.id, 'Internal transfer', [[w, 'D', amt], [walletCode(to.id), 'C', amt]]); return t; }); }
}
const invest = (u: any, name: string, amt: number, days: number) => queue.push([days, () => tx(async c => {
  const p = await one(c, `SELECT ${PRODUCT} FROM investment_products p JOIN investment_product_versions v ON v.id=p.current_version_id JOIN investment_categories c ON c.id=v.category_id WHERE p.id=$1`, [products[name]]);
  const j = await lastJournal(c), { id, t } = await createInvestment(c, u, p, amt, addDays(today, -days));
  await backdate(c, days, j);
  for (const [tb, x] of [['transactions', t.id], ['investments', id]]) await c.query(`UPDATE ${tb} SET created_at=now()-make_interval(days=>$2) WHERE id=$1`, [x, days]);
})]);
invest(users[0], 'Steady 12', 500_000, 25); invest(users[0], 'Rooftop Solar Growth', 200_000, 12);
invest(users[1], 'Monthly Income Plan', 600_000, 24); invest(users[1], 'Harvest Season Note', 150_000, 10);
invest(users[2], 'Market Traders Fund', 300_000, 18); invest(users[2], 'Courtyard Homes', 400_000, 2);
invest(users[3], 'Steady 12', 800_000, 15); invest(users[4], 'Harvest Season Note', 700_000, 8);
for (const [name, amt] of [['Steady 12', 25_000_000], ['Monthly Income Plan', 25_000_000], ['Harvest Season Note', 5_000_000]] as const) money(20, async c => {
  const t = await insertTx(c, { type: 'pool_funding', kind: 'FND', status: 'completed', amount: amt, admin: admins.finance, description: 'Returns funding', metadata: { productId: products[name], note: 'Demo opening performance record' } });
  await post(c, t.id, 'Returns funded', [[ACC.treasury, 'D', amt], [poolCode(products[name]), 'C', amt]]); return t; });
for (const [, run] of queue.sort((a, b) => b[0] - a[0])) await run();
await pool.query(`UPDATE ledger_journals SET created_at=now()-interval '30 days' WHERE description='Simulated opening treasury'`);
await pool.query(`UPDATE transactions SET created_at=now()-interval '30 days', completed_at=now()-interval '30 days' WHERE type='opening'`);
await pool.query('UPDATE kyc_records k SET created_at=u.created_at FROM users u WHERE u.id=k.user_id');
await pool.query('ALTER TABLE ledger_journals ENABLE TRIGGER journals_ro');
await runReturns();
out.push('', `Customer password: ${customerPw}`, `Customer PIN: ${pin}`, ...users.map(u => `  ${u.email}`));
writeFileSync(process.env.DEMO_CREDENTIALS_FILE || '.demo-credentials', out.join('\n') + '\n', { mode: 0o600 });
console.log(out.join('\n') + '\n\nSaved to .demo-credentials');
await pool.end();
