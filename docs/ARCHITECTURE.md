# Architecture

One Node process serves the API and both web apps. PostgreSQL holds everything.

| Part | Where |
|---|---|
| Customer app | `web/src/customer` |
| Admin dashboard | `web/src/admin` |
| Shared interface parts, charts, API client | `web/src/shared` |
| API and business rules | `server/src` |
| Schema | `server/migrations` |

## Money

- Amounts are whole cents, rates are basis points. Nothing uses floating point money.
- Every movement is a journal with equal debits and credits (`ledger.ts`). The database rejects unbalanced journals and any edit or deletion of posted entries.
- A balance changes only by posting a journal, inside one transaction with row locks. No endpoint sets a balance, for administrators either.
- Requests that move money carry an idempotency key, so a repeated click or retry cannot pay twice.
- Customer wallets and principal are liabilities. Only fees are revenue.

## Investments and returns

- Publishing a product freezes that version. An investment keeps the version the customer accepted.
- Four calculations: fixed amount, percentage of principal, simple annual, monthly compound (`calc.ts`). The product editor preview and the customer calculator call the same code.
- Projected, accrued and paid are three separate figures everywhere.
- Returns are paid only from money funded for that product, with evidence recorded. If the pool is short, the payout fails and can be retried.

## People and permissions

- Roles: Super Admin, Finance, Investment Manager, Support, Compliance, Auditor. The server checks each permission; the menu only hides what would be refused.
- Treasury movements and payouts at or above the configured amounts need two different administrators.
- Contact details are masked for roles without access.
- Every administrative action goes to an audit log the database will not let anyone alter.
- Limits come from the customer's level (`settings.levels`), then anything set on the account (`limits.ts`). The most an account can hold is checked after the credit, inside the same database transaction, so it cannot be raced. Payouts and refunds are never blocked by it.
- Nobody can make a transaction until an administrator approves them (`requireProfile`). The app mentions this only when they try.
- Demo mode (`access.ts`) is the launch switch, in Settings. While it is on, sign-up needs the team code, and money can be created in the treasury. The server refuses to turn it off until `readiness()` passes: payments (`LIVE` in `provider.ts`), identity checks, no opening balances, and a support email. Nothing outside that Settings tab mentions it, and `e2e/run.mjs` fails if any screen, message, receipt or report does.
- `notify()` is the one way to tell a customer something. It writes the in-app notice, the phone notification and the email together, with the amount and the person in `meta`. The email design is `html()` in `email.ts`.
- Only a Super Administrator can add or change Super and Sub Super Administrators.
- `push.ts` accepts only the known browser push services as delivery addresses. Its keys are created on first use and kept encrypted in the database.

## Security

Scrypt password and PIN hashes; hashed session tokens in HttpOnly, SameSite=Strict cookies; authenticator-app codes that cannot be reused; passkeys for biometric sign-in; lockouts and rate limits; header and origin checks against CSRF; strict Content-Security-Policy; signed, single-use payment callbacks; encrypted authenticator secrets.

## Swapping the sandbox for a provider

`provider.ts` is the only place that talks to payments. It starts a payment, then completes it from a signed callback. A real provider would replace those two functions.
