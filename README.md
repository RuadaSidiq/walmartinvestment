# Crestfield

A working **demonstration** of a wallet and investment platform: a mobile-first customer app, a separate admin dashboard, and a ledger-based backend.

**No real money moves.** Payments go to a built-in sandbox, SMS is only recorded, email is sent only if you add a Resend key, and identity documents are generated test files. Every screen, receipt and export says so.

## Run it

You need Node 22.18 or later and PostgreSQL 16.

```bash
createuser crestfield --pwprompt && createdb crestfield --owner crestfield
```
```bash
cp .env.example .env && npm install
```
```bash
npm run seed && npm run build && npm start
```

- Customer app: http://localhost:4000
- Admin dashboard: http://localhost:4000/admin
- Logins: written to `.demo-credentials` by the seed (git-ignored, new passwords each time)

To develop, run `npm run dev:api` and `npm run dev:web` in two terminals.

## Try the main story

1. Open an account in the customer app. Its balance is zero.
2. In the admin dashboard, open **All customers**, choose the new person and **Send demo funds**. The demo treasury starts at $50 billion.
3. As the customer: verify email, create a PIN and finish the profile with made-up details. Approve it under **Identity checks**.
4. Send money, then invest in a product.
5. In **Returns and payouts**, use **Move demo clock** to reach maturity, then approve, fund and release the payout.

## Checks

```bash
npm run typecheck && npm test && npm run test:e2e
```

`npm test` needs a `crestfield_test` database. `test:e2e` needs `npm run build` first, Playwright with Chromium, and a database user allowed to create databases (it only ever resets one with `e2e` in its name).

## More

- [Development log](docs/DEVELOPMENT_LOG.md): what was built, decisions, known limits
- [Architecture](docs/ARCHITECTURE.md): how money, returns and permissions work
- [Deployment](docs/DEPLOYMENT.md): preparing a server, backup and recovery, what must happen before real money
