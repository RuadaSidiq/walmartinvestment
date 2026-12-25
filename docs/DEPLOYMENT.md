# Deployment preparation

The chosen address is `bbwallet.site`: a parked domain with no website or mail. The demo is hosted free on Netlify with Netlify Database (PostgreSQL). A VPS setup is kept below as an alternative.

## Free hosting: Netlify

`netlify.toml` holds the settings. Netlify's CDN serves the pages and `netlify/server/index.ts` runs the backend on Netlify Server. The `@netlify/database` package makes Netlify create the database. Each production build updates it, and the first one adds the sample data.

1. On Netlify, import this repository and choose the branch to publish.
2. Add `APP_ORIGIN`, `ENCRYPTION_KEY`, `WEBHOOK_SECRET` and `SEED_ADMIN_PASSWORD`, and for email `RESEND_API_KEY` and `EMAIL_FROM`. Do not set `NODE_ENV`: the build needs the development packages, and the server sets it itself. To use another PostgreSQL database, set `DATABASE_URL`.
3. Deploy, then sign in at `/admin`, change the password and turn on two-factor.
4. Add `bbwallet.site` as the primary domain, set the DNS records Netlify shows, and make sure it is listed in `APP_ORIGIN`. Changing a variable needs a new deploy.

Limits, checked December 2026:

- Netlify's free plan has 300 credits a month. An hour of use costs about 13 (server 3, database 10) and each production deploy 15, plus a little for traffic. That is roughly 20 hours. When they run out, **every site in the same Netlify team** pauses until the next month. An outside database such as Neon's free plan avoids the database share.
- The server sleeps after 5 idle minutes. The next visit takes a few seconds longer, and queued emails, settlements and returns wait until then.
- Netlify Server is in early access until 7 January 2027.

## Requirements

- Node 22.18+ and **PostgreSQL 16**. MySQL will not work, so shared hosting that only offers MySQL needs an external PostgreSQL database, or use a VPS.
- HTTPS on your own domain. Production cookies and passkeys do not work without it.

## Environment

| Name | Value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | PostgreSQL connection string |
| `APP_ORIGIN` | Exact public address, for example `https://demo.example.com`. Several can be listed with commas; the first is used in emails and for passkeys. Sign-ins from any other address are refused |
| `ENCRYPTION_KEY`, `WEBHOOK_SECRET` | `openssl rand -hex 32` each. Keep them outside the repository |
| `SEED_ADMIN_PASSWORD` | A strong password, needed only while seeding |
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
   docker compose -f deploy/compose.yml exec -e SEED_ADMIN_PASSWORD=... -e DEMO_CREDENTIALS_FILE=/dev/stdout app node server/src/seed.ts
   ```
6. Check `/api/health`, sign in to `/admin`, change the password and turn on two-factor.
7. Schedule `deploy/backup.sh` daily.

## Email

With a Resend key set, these are really sent: the welcome email, email verification and password reset codes, and approval, transfer and funds messages. Transfer messages go only to verified addresses. Everything else, and all SMS, stays in the admin outbox. Emailed codes are hidden from staff and erased after sending. Verify the domain in Resend first, or every send is refused; the outbox shows the reason.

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

**To go live**, a developer adds a payment adapter and an identity provider in `server/src/provider.ts` and marks each in `LIVE`, on a new empty database without the opening treasury in `baseline.ts`. Then a Super Administrator sets the support email and turns test mode off in Settings. Every notice, on screens, emails, receipts and exports, goes with it.

The platform must not take real payments or investments as it stands. First: the regulatory authorisations for payments and for offering investments in each country, provider and custody agreements, real identity and sanctions checks, legal review of product terms, an independent security test, shared rate limiting, monitoring and on-call cover, and tested disaster recovery.
