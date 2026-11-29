# Production release checklist

The steps to put a version in production on Railway, in order. [DEPLOY.md](../DEPLOY.md) explains each variable.

## 1. Before the release (on a computer with the repository)

1. `pnpm install`, then `pnpm test` (unit tests) and `pnpm typecheck`.
2. `pnpm e2e` (end-to-end tests, about 6 minutes). It needs PostgreSQL running locally and Google Chrome installed,
   and rebuilds the test database `<your database>_e2e` from every migration (it never touches another database).
   Every test must pass. The HTML report is in `e2e/report/index.html`.
3. Merge into `main` and push. Railway builds both services from `main`.

## 2. Production variables (Railway → production environment)

Check these exist before the first deploy of this version. Variables only take effect after a redeploy.

**API service**

| Variable | Required | Note |
|---|---|---|
| `DATABASE_URL` | yes | The Railway PostgreSQL reference |
| `NODE_ENV` | yes | `production` |
| `CORS_ORIGINS` | yes | `https://kouland.com,https://www.kouland.com` |
| `APP_URL` | yes | `https://kouland.com` (links in emails) |
| `PUBLIC_API_URL` | yes | `https://api.kouland.com` (no `/api`): webhooks, Twilio and mailbox sign-in come back here |
| `COOKIE_DOMAIN` | yes | `kouland.com`, so the CRM session works between the website and the API |
| `INTEGRATIONS_KEY` | yes | 64 hex characters (`openssl rand -hex 32`). **Keep it**: changing it makes the stored webhook secrets and mailbox sign-ins unreadable |
| `BREVO_API_KEY`, `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME`, `CONTACT_INBOX_EMAIL`, `CAREERS_INBOX_EMAIL` | yes | Emails (contact form, invitations, notifications) |
| `CRM_TIME_ZONE` | recommended | e.g. `America/Chicago`, for reminder emails |
| `TWILIO_*` | when the phone is used | See DEPLOY.md → Phone |
| `GOOGLE_*` or `MICROSOFT_*` | when inboxes are used | See DEPLOY.md → Email |

**Website service** (set **before** the build; after changing one, redeploy)

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_API_URL` | `https://api.kouland.com/api` |
| `NEXT_PUBLIC_SITE_URL` | `https://kouland.com` |

## 3. Deploy

1. Railway deploys `main`. The API's start command runs `prisma migrate deploy` first, so new tables are created
   automatically; watch the API logs for `All migrations have been successfully applied`.
2. First release only: create the first administrator from the API service's console (DEPLOY.md → First CRM
   administrator).

## 4. Check the live site (about 10 minutes)

1. `https://api.kouland.com/api/health` answers `{"status":"ok"}` (it also checks the database).
2. `https://kouland.com` opens in English, French and Spanish; the menu works on a phone.
3. Send the contact form and check the email reaches `CONTACT_INBOX_EMAIL`.
4. Send a test from **Report an issue**: the ticket appears in the CRM and the bell shows it.
5. `https://kouland.com/admin`: sign in as the administrator, open Dashboard, Customers, Sales, Tickets, Tasks &
   appointments, Recruitment, HR.
6. Settings → Accounts: invite one real person and check they receive the email and can choose a password.
7. Phone and Email (when set up): Settings → Phone shows **Connected**; Settings → Emails shows each inbox working.

## 5. If something goes wrong

- **The API does not start after a deploy**: open its logs. A missing variable is named there. A failed migration is
  shown with the statement that failed; fix it in a new migration (never edit an applied one) and redeploy.
- **Go back to the previous version**: Railway → the service → Deployments → the previous deployment → Redeploy.
  Nearly every migration only adds tables and columns, so the previous version keeps working with the newer
  database. The exception so far is `20261128180000_shared_email_inboxes`, which replaced the personal mailboxes:
  a version older than it cannot use email with a newer database. Check `apps/api/prisma/migrations` for removed
  tables or columns before going back across a release.
- **Backups**: turn on Railway's PostgreSQL backups (database service → Backups) and keep at least 7 days. Before a
  risky release, take a manual backup there.
