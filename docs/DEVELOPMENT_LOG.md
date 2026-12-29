# Development log

## Phase 1: Foundations
Schema and migrations, double-entry ledger, sessions, audit log, roles, settings, demo seed. The database itself blocks unbalanced journals and edits to history.

## Phase 2: Accounts and wallet
Registration, sign-in, email and phone codes, password reset, PIN, authenticator app, passkeys, identity checks. Deposits, withdrawals, internal and bank transfers, beneficiaries, limits, PDF receipts, fraud flags. New accounts start at zero.

## Phase 3: Investments
Categories, versioned products, marketplace, calculator, terms acceptance, holds for reviewed products, portfolio, early withdrawal.

## Phase 4: Returns
Daily accrual, schedules, payout approval and release, returns funding, calendar, demo clock.

## Phase 5: Admin dashboard and design
Dashboard for every backend function. Early screens looked like a generic template and were redrawn as a printed account statement: rules instead of boxes, tables, hanging headings. Product pictures are field plans whose shaded plots show how much has been taken up. The front page uses captures of the app itself (`node e2e/capture.cjs` refreshes them).

## Phase 6: Checks and preparation
Browser journeys, backup and restore rehearsal, security review, deployment notes.

Problems found and fixed here:
- Typing in a new product before its defaults arrived discarded them, including the terms. The editor now waits.
- Seeded history was posted out of date order, so running balances looked wrong. It is now posted oldest first.
- Axis labels on charts were hidden by a style rule meant for the field plans.

## Phase 7: Email and server setup
Account and transfer emails through Resend, with retries and no duplicates. Names can no longer contain links, because they appear in emails to other people. Docker setup with PostgreSQL and automatic HTTPS, rehearsed locally including first-time data and backup.

## Phase 8: Two-stage sign-up
Opening an account asks for full name, email, password and its confirmation. A second stage takes country, address, date of birth, ID front and back, and SSN. It can be skipped, but the server refuses deposits, transfers, withdrawals and investments until it is submitted. Receiving money still works. Phone is now optional, so verifying email alone reaches the second level.

The ID is drawn by the app, with no upload. The SSN must start with 000, which is never issued: a real one is stopped in the browser, refused by the server, and only the last four digits of the made-up one are kept.

## Phase 9: Free hosting
Prepared for Netlify, after paid hosting was ruled out. The app runs unchanged as a Netlify Server; background jobs moved to `jobs.ts` so both entry points share them, and `prepare.ts` updates the database during a build. Tested with Netlify's build and local runtime, and by running the packaged server on its own. The database is Netlify's own, which needs no other account.

## Phase 10: People, phones and staff control
- **Sending** starts with people: recent faces, suggestions while typing a name, then amount, PIN and the new balance. Both sides get an in-app notification, and an email if their address is verified. Search shows only a name, picture and the last four account characters, is rate limited, and customers can hide from it.
- **Pictures** are cropped and re-encoded on the phone, and the server strips metadata again. Sample people have drawn portraits (`web/public/people`), not photos of anyone.
- **Phone app:** installable, with its own number pad, bottom-sheet dialogs and phone notifications through the browser's push service. The service worker stores only the app's own files, never anything from `/api` or the admin area.
- **Staff control:** six limits per level or per account (one payment, sent per day, sends per day, one withdrawal, withdrawn per day, most the account can hold), five feature switches, and audited account actions. Balances still move only through the ledger.
- **Sub Super Administrator:** full powers, except over the two top roles and adding to the treasury.
- **Treasury top-up:** a Super Administrator can add simulated money, with a reason, as a balanced ledger entry.

## Phase 11: Simpler, and ready for a launch switch
- **Test mode switch** in Settings replaces the fixed demo label. It turns off only when real payments, real identity checks, a clean ledger and a real support email are in place.
- **Sign-up** asks for name, email, phone and password, with an eye to see the password. The profile is country, address, date of birth and an optional picture. The drawn test ID and made-up SSN are gone: real documents belong with an identity provider.
- **Approve people:** every new account is listed for staff, and cannot transact until approved.
- **Sample people** no longer appear when sending. Only people who signed up can be found.
- **Design:** one job per screen, white panels, softer corners. New public page.

## Phase 12: Team launch
- **Demo mode** replaces the test notice. The app, emails, receipts and reports no longer say demo or test. While it is on, only people with the team code can sign up. A browser check fails if the wording returns.
- **First steps after sign-up:** get the app, confirm the email, turn on notifications. Each can be skipped.
- **Notices:** a new email design with the person, the amount and the details; a banner in the app; the sender's picture on phone notifications. All money movements are emailed.
- **Support:** a page in the app, messages in the admin with answers, and contact details set in Settings. The email sender, footer, and bank names are set there too.

## Phase 13: Switches
- Demo mode, invite code, bank, and each detail asked in the profile (phone, address, date of birth, SSN, ID photos) are switches in Settings with no conditions.
- Nobody can add or withdraw money while no bank is connected, and the screens say so. The old button that completed a deposit by itself is gone, and so is the timer that completed withdrawals.
- Sign-up asks for name, email and password. The phone number moved to the profile and needs no country code.

## Phase 14: Vercel
- Netlify's free allowance ran out and paused the site, so hosting moved to Vercel with a new Neon database. The old database can only be read from inside Netlify, so its accounts did not move.
- Administrators can reset a forgotten password with an emailed code. The code never shows in the message outbox, and two-factor stays on.
- Super and Sub Super Administrators add funds with just an amount. Each one is still a balanced ledger entry, recorded with their name.
- One Limits page: for everybody, for one account, and second approval for administrators. Second approval is off by default and never applies to Super Administrators. When on, approvers get an email, a count in the menu and a notice on every page.
- Staff can send a pop-up message to one person or everybody. It stays until it is closed. Payments that were refused are listed for a week with the reason, so staff can help. The PIN and the recipient are never kept there.
- Approve people lists what is missing or wrong for each person before a decision, and can send them the steps.
- Install steps follow the device and browser in use. They show after signing in until the app is added; "Not now" hides them for a week.

## Decisions
- **Name:** Crestfield, with no reference to any other company. It is set in `server/src/brand.ts`, not in admin settings, so receipts and exports cannot be relabelled. The test notice cannot be turned off either.
- **Currency:** US dollars, one currency, also set in `brand.ts`.
- **Administrators cannot edit balances.** They send or take back funds, with a reason, through the ledger.

## Known limits
- SMS is never sent. Email is sent only when a Resend key is set; otherwise codes appear on screen and reset codes in the admin message outbox.
- Payments, the exchange with providers and identity documents are simulated.
- One currency, one language, one server instance.
- Passkeys were tested with a virtual authenticator, not physical phones. Phone notifications were tested up to the push service, not on a physical phone.
- On iPhone and iPad, notifications work only after the app is added to the Home Screen.
- Bank payments find the bank by routing number or name (`server/src/bankdata.ts`, FedACH directory of December 2018 with later mergers renamed). They stay processing until a provider confirms them or the team pays them by hand with the bank's confirmation number. One nobody has started goes back after 7 business days. Logos in `web/banks.pack` (one file, unpacked by `web/vite.config.ts`) come from each bank's own website, found through the FDIC and NCUA lists and matched by name and state; they belong to those banks. A receipt never calls an unconfirmed payment paid.
- Sign-up runs in a fixed order (`web/src/customer/Setup.tsx`): confirm the email, add details, create a PIN. None can be skipped, and the server refuses details before the email is confirmed. The picture, the app and notifications come after and can be skipped. Emails have their own wording, `MAIL` in `server/src/notify.ts`; a template saved in Settings replaces it.
- Staff review everything a person sent on one page (`web/src/admin/Review.tsx`, `/kyc/:id`), mark each part correct or wrong, then decide. The marks are kept with the decision. The full SSN is fetched only on request, for roles with `customers.sensitive`, and each look is in the audit log.
- Staff can ask one customer for anything (`info_requests`, `/admin/requests`): a heading and a reason. The customer gets a pop-up, an email and a card on the home page, and types an answer or adds a photo or PDF. Answers and files are encrypted; only roles with `customers.sensitive` see them, and each look is in the audit log. Requests for passwords, PINs or codes are refused.
