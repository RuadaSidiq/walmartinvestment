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
- Switches (`access.ts`) live in Settings and never wait for each other. **Demo mode** allows the treasury to be increased and the date moved by hand. **Invite code** limits sign-up. **Bank** opens deposits and withdrawals. Transfers to other banks never need it: they wait on the admin Bank transfers page, where one person at a time pays each from the company's own bank account and records the bank's confirmation number (`byHand` in `provider.ts`). The rest choose what a profile asks for. Nothing outside that Settings tab mentions demo mode, and `e2e/run.mjs` fails if any screen, message, receipt or report does.
- Outside payments stay pending until the provider reports them, signed, to `/api/webhooks/payments`. No screen or timer completes one. **To connect a provider:** add an adapter in `provider.ts` that sends the payment with its `provider_ref`, point the provider's callback at the webhook, then turn the switch on.
- Social Security numbers and ID photos are encrypted with `ENCRYPTION_KEY`. Staff who can see private details get the last four digits and the photos, and each viewing is in the audit log. `kyc_records.ssn_enc` holds the full number for an identity adapter.
- `notify()` is the one way to tell a customer something. It writes the in-app notice, the phone notification and the email together, with the amount and the person in `meta`. The email design is `html()` in `email.ts`.
- Only a Super Administrator can add or change Super and Sub Super Administrators.
- `push.ts` accepts only the known browser push services as delivery addresses. Its keys are created on first use and kept encrypted in the database.

## Security

Scrypt password and PIN hashes; hashed session tokens in HttpOnly, SameSite=Strict cookies; authenticator-app codes that cannot be reused; passkeys for biometric sign-in; lockouts and rate limits; header and origin checks against CSRF; strict Content-Security-Policy; signed, single-use payment callbacks; encrypted authenticator secrets.

## Connecting a payment provider

`provider.ts` is the only place that talks to payments. An adapter sends the payment out; the signed callback completes it.
