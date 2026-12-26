# Deployment preparation

The live address is `bbwallet.site`, hosted on Vercel (project `crestfield`) with a Neon PostgreSQL database, both on free plans. A VPS setup is kept below as an alternative.

## Hosting: Vercel

`npm run build:vercel` makes everything: `vercel/build.mjs` lays out the pages, one function (`vercel/server.ts`) and the routes, and `vercel/prepare.mjs` updates the database, in production builds only. The first build adds the sample data. To test the exact output on a computer: `VERCEL_ENV=preview npm run build:vercel`, then `E2E_SERVER=vercel/local.mjs npm run test:e2e` with `ENCRYPTION_KEY` and `WEBHOOK_SECRET` set.

1. Create a project and add a Neon database from Vercel's Storage tab, connected to **Production only**. It sets `DATABASE_URL`.
2. Add `APP_ORIGIN`, `ENCRYPTION_KEY`, `WEBHOOK_SECRET`, `SEED_ADMIN_PASSWORD`, `CRON_SECRET`, `SUPPORT_EMAIL`, and for email `RESEND_API_KEY` and `EMAIL_FROM`, for Production only.
3. Deploy, then add the domain and set the DNS records Vercel shows. Every address people use must be in `APP_ORIGIN`.

Pushing to GitHub does not deploy yet: Vercel's GitHub connection has no access to this repository. Connect it under the project's Settings, Git, and set the production branch.

How it differs from a normal server:

- The function stops after each reply, so queued emails and phone notifications are sent straight after the reply that caused them. A failed one is tried again on a later visit. `/api/cron` runs once a day to work out returns.
- Rate limits are counted inside each copy of the function, so they are looser when several run. Account lockouts after wrong passwords or PINs are in the database and always hold.

Limits, checked December 2026:

- Vercel's free Hobby plan is for **non-commercial, personal use**. Move to a paid plan before the business opens to customers.
- Neon's free plan gives 1 GB and 100 compute hours a month, and sleeps when idle, so the first visit after a break is slower.

## Requirements

- Node 22.18+ and **PostgreSQL 16**. MySQL will not work, so shared hosting that only offers MySQL needs an external PostgreSQL database, or use a VPS.
- HTTPS on your own domain. Production cookies and passkeys do not work without it.

## Environment

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | PostgreSQL connection string |
| `APP_ORIGIN` | Exact public address, for example `https://app.example.com`. Several can be listed with commas; the first is used in emails and for passkeys. Sign-ins from any other address are refused |
| `ENCRYPTION_KEY`, `WEBHOOK_SECRET` | `openssl rand -hex 32` each. Keep them outside the repository |
| `SEED_ADMIN_PASSWORD` | A strong password, needed only while seeding |
| `CRON_SECRET` | Vercel only: a random value Vercel sends with the daily job |
| `TRUST_PROXY` | Number of reverse proxies in front, usually `1`. Rate limits and audit IPs are wrong without it |
| `RESEND_API_KEY`, `EMAIL_FROM` | Optional, for real email. Use a sending-only key and an address on a domain verified in Resend |

Losing `ENCRYPTION_KEY` makes stored authenticator secrets unreadable, so back it up separately from the database.

## Steps on a VPS with Docker

1. Point the domain and its `www` name at the server. Open only ports 22, 80 and 443.
2. Copy the repository to `/opt/crestfield`.
3. Create `deploy/.env` (mode 600) with `DOMAIN`, `DB_PASSWORD` (`openssl rand -hex 24`), `ENCRYPTION_KEY`, `WEBHOOK_SECRET`, and optionally `RESEND_API_KEY` and `EMAIL_FROM`.
4. Start it. Caddy obtains the HTTPS certificate and migrations run by themselves.
   ```bash
   docker compose -f deploy/compose.yml up -d --build
   ```
5. Once, on the empty database, add the sample data. Logins are printed, so save them.
   ```bash
   docker compose -f deploy/compose.yml exec -e SEED_ADMIN_PASSWORD=... -e CREDENTIALS_FILE=/dev/stdout app node server/src/seed.ts
   ```
6. Check `/api/health`, sign in to `/admin`, change the password and turn on two-factor.
7. Schedule `deploy/backup.sh` daily.

## Email

With a Resend key set, every notice is emailed except new products, to addresses the customer has confirmed (the welcome email and codes go out before that). Support messages go to the support address. `SUPPORT_EMAIL` sets that address until one is saved in Settings. Text messages stay in the admin outbox.

Passkeys belong to a domain: changing it means customers add their devices again.

Run **one instance**. Rate limits are kept in memory; move them to a shared store before adding more.

## Backup and recovery

```bash
DATABASE_URL=... scripts/backup.sh
```
```bash
DATABASE_URL=...new-empty-database scripts/restore.sh backups/FILE.dump
```

Back up at least daily, copy dumps off the server, and rehearse a restore monthly. The restore script refuses a database that already has tables and confirms that debits equal credits. To recover: restore into a new database, point `DATABASE_URL` at it, start, and check Overview and the reconciliation report.

## Before any real money

**To go live**, a developer adds a payment adapter in `server/src/provider.ts`, points the provider's callback at `/api/webhooks/payments`, and connects an identity provider. An administrator then turns on Bank, Mobile money, Social Security number and Photo of ID in Settings, Switches, and turns demo mode off. The switches do not check any of this. Start on a new empty database, without the opening treasury in `baseline.ts`, so every balance is backed by money in a bank.

The platform must not take real payments or investments as it stands. First: the regulatory authorisations for payments and for offering investments in each country, provider and custody agreements, real identity and sanctions checks, legal review of product terms, an independent security test, shared rate limiting, monitoring and on-call cover, and tested disaster recovery.
