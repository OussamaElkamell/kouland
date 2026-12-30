# Deploying Kouland

Two services from this one repository, plus a PostgreSQL database:

| Service | Address | Runs on | Deployed by | Health check |
|---|---|---|---|---|
| **web** | `https://kouland.com` | Cloudflare Workers (OpenNext) | `.github/workflows/deploy-web.yml` | `/en` |
| **api** | `https://api.kouland.com` | VPS: Docker container behind Caddy | `.github/workflows/deploy-api.yml` | `/api/health` |
| **database** | — | VPS: PostgreSQL container, nightly dumps | Ansible (`infra/ansible`) | — |

Pushing to `main` deploys what changed: website files → the website; API files → the API (after its tests pass);
shared packages → both. Either can also be run by hand: GitHub → Actions → the workflow → **Run workflow**.
Every pull request runs `.github/workflows/ci.yml` (types and unit tests).

## Cloudflare + VPS

### 1. The VPS (once, with Ansible)

A fresh Ubuntu 24.04 or Debian 12 server (2 GB RAM is enough; x86 or ARM) and your SSH key on it. Ansible runs from
your computer (on Windows: inside WSL, `sudo apt install ansible`):

```sh
cd infra/ansible
ansible-galaxy collection install -r requirements.yml
cp inventory.example.yml inventory.yml                       # the VPS's address and sign-in account
cp group_vars/all/vault.example.yml group_vars/all/vault.yml # the secrets (copy them from Railway's api variables)
ansible-vault encrypt group_vars/all/vault.yml
ssh-keygen -t ed25519 -N "" -C github-actions-deploy -f deploy_key  # the key GitHub Actions deploys with
```

Put the content of `deploy_key.pub` in `deploy_ssh_public_key` in `group_vars/all/vars.yml` (and your own public key
in `admin_ssh_public_keys` if you want to sign in as `deploy`). Check the other settings there (`api_domain`,
`acme_email`, `api_env`), then:

```sh
ansible-playbook site.yml --ask-vault-pass
```

It updates the system and turns on automatic security updates, allows only SSH (keys only, rate-limited), HTTP and
HTTPS through the firewall, installs fail2ban and Docker, creates the `deploy` account and sets up `/opt/kouland`:

| File in `/opt/kouland` | What it is |
|---|---|
| `compose.yml` | PostgreSQL, the API and Caddy (HTTPS certificates from Let's Encrypt, renewed by Caddy) |
| `api.env` | The API's variables, from `vars.yml` (`api_env`) and the vault (`api_secrets`) |
| `.env` | `API_TAG`: the image version running. Written by each deploy |
| `deploy.sh <tag>` | Runs that image version; goes back to the previous one if it does not become healthy |
| `backup.sh` | Dumps the database to `backups/` (run every night at 03:00 UTC, kept 14 days) |
| `restore-from-railway.sh` | The one-time copy of Railway's database (step 4) |

Run the playbook again after changing a setting or a secret: it only applies what changed and restarts the API if
its variables changed. **Copy the backups off the server too** (another provider's storage or your computer, e.g.
`scp deploy@<vps>:/opt/kouland/backups/*.dump .`): a dump on the same disk does not survive losing the server.

### 2. DNS in Cloudflare

- `api.kouland.com`: an **A** record to the VPS's IPv4 address (and **AAAA** to its IPv6 if it has one), proxy
  status **DNS only** (grey cloud). Caddy gets the certificate itself, and the API sees each visitor's address
  (`TRUST_PROXY=1`, set in `vars.yml`).
- `kouland.com` and `www.kouland.com`: created by the website's deploy (`routes` in `apps/web/wrangler.jsonc`).
  Delete the old records pointing at Railway first, or the deploy refuses the names. Until then, leave them: the site
  stays on Railway.

### 3. GitHub settings (repository → Settings)

**Secrets and variables → Actions → Secrets:**

| Secret | Value |
|---|---|
| `DEPLOY_HOST` | The VPS's address (IP or name) |
| `DEPLOY_SSH_KEY` | The content of `infra/ansible/deploy_key` (the private half). Then delete the file from your computer |
| `DEPLOY_KNOWN_HOSTS` | The output of `ssh-keyscan -t ed25519 <vps address>`: GitHub then refuses to deploy to an impostor server |
| `CLOUDFLARE_API_TOKEN` | Cloudflare → My Profile → API Tokens → Create Token → template **Edit Cloudflare Workers**, for your account and the `kouland.com` zone |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare dashboard → Workers & Pages → Account ID (right side) |

**Variables** (optional, these are the defaults): `NEXT_PUBLIC_API_URL` = `https://api.kouland.com/api`,
`NEXT_PUBLIC_SITE_URL` = `https://kouland.com`.

**Environments → production** is created by the first deploy; add **Required reviewers** there if every deploy
should wait for an approval.

The API image is stored privately in GitHub's registry (`ghcr.io/<owner>/kouland-api`, under the repository's
Packages). Each deploy lets the VPS pull it with that job's temporary token, so no registry password is kept on the VPS.

### 4. Moving from Railway

1. Steps 1–3 above. Run **Deploy API** by hand (Actions → Deploy API → Run workflow): the API starts on the VPS with
   an empty database, and `https://api.kouland.com` still points at Railway.
2. At a quiet moment, copy the data. On the VPS (`ssh deploy@<vps>`), with Railway's *public* database address
   (Railway → database → Connect → Public network):

   ```sh
   cd /opt/kouland && RAILWAY_DATABASE_URL='postgresql://…' ./restore-from-railway.sh
   ```

3. Point `api.kouland.com` at the VPS (step 2) and check `https://api.kouland.com/api/health`.
4. Delete Railway's `kouland.com` and `www` records in Cloudflare and run **Deploy website** by hand.
5. Check "After deploying" below, sign in to the CRM, open a customer and a platform.
6. Twilio, Google and Microsoft keep working: their addresses use `PUBLIC_API_URL`, which does not change.
7. After a few days without problems, remove the Railway services (and `apps/*/railway.json`).

`INTEGRATIONS_KEY` must be the same as on Railway, or stored webhook secrets and mailbox connections become unreadable.

### Day to day

```sh
ssh deploy@<vps>
cd /opt/kouland
docker compose ps                       # what runs, and whether the API is healthy
docker compose logs -f --tail 100 api   # the API's log
./deploy.sh <older tag>                 # go back to an earlier version (tags: Actions runs or GitHub → Packages)
./backup.sh                             # a backup now
docker compose exec api node dist/cli/create-admin.js   # create or reset a CRM administrator
```

The website's logs: Cloudflare → Workers & Pages → `kouland-web` → Logs. A previous website version: same page →
Deployments → Rollback.

Locally, `pnpm --filter @kouland/web cf:preview` builds the Cloudflare version of the site and runs it in Cloudflare's
local runtime (on Windows, from WSL: the build needs Linux symlinks).

## Railway (previous hosting)

Create both services from the same GitHub repository and give each one these settings:

| Setting | api | web |
|---|---|---|
| Root Directory | *(empty: the repository root)* | *(empty: the repository root)* |
| Config file path (Settings → Config-as-code) | `/apps/api/railway.json` | `/apps/web/railway.json` |

The config files set the builder, build and start commands, the health check and which file changes trigger a
redeploy. If a service has its own Build Command in Railway's settings, that one wins over the config file; the
equivalent `pnpm --filter @kouland/web build` / `pnpm --filter @kouland/api build` also work, because each app's
`build` script first builds the shared packages it imports (`packages/contracts`, `packages/api-client`). Keep the root directory empty: both apps need the shared packages in `packages/` and the lockfile at
the root.

Do **not** set `NODE_ENV`. Railway passes service variables to the build too, and with `NODE_ENV=production` pnpm
skips dev dependencies, which the build needs (Nest CLI, Prisma CLI, TypeScript, Tailwind). It is not needed at
run time either: `next start` always serves the production build, and the API only uses `NODE_ENV` for defaults
that the variables below set explicitly (`CORS_ORIGINS`, `TRUST_PROXY`).

Both services listen on the port Railway gives them (`PORT`).

## Before each deploy

- Run `pnpm e2e` and follow [docs/RELEASE.md](docs/RELEASE.md).
- Commit `pnpm-lock.yaml` whenever dependencies change. Build servers refuse to modify the lockfile.
- The pnpm version is pinned in the root `package.json` (`packageManager`).
- `.env` files are git-ignored. Put the values below in the host's variables instead.

## API variables (`api.kouland.com`)

| Variable | Value |
|---|---|
| `DATABASE_URL` | The PostgreSQL connection string (on Railway: reference the database's `DATABASE_URL`) |
| `CORS_ORIGINS` | `https://kouland.com,https://www.kouland.com` |
| `BREVO_API_KEY` | Brevo API key |
| `MAIL_FROM_EMAIL` | `noreply@kouland.com` (kouland.com must be verified in Brevo) |
| `MAIL_FROM_NAME` | `Kouland Technology` |
| `CONTACT_INBOX_EMAIL` | `contact@koulandtechnology.com` |
| `CAREERS_INBOX_EMAIL` | Optional. Inbox for job applications (CV attached). Defaults to `CONTACT_INBOX_EMAIL` |
| `TRUST_PROXY` | `1` (Railway's proxy). Use `2` if Cloudflare is also in front. Needed so rate limits count each visitor separately |

| `COOKIE_SECURE` | Optional. The CRM session cookie is HTTPS-only when the request came over HTTPS (needs `TRUST_PROXY`); `true` forces it |
| `CRM_TIME_ZONE` | Optional. Time zone used to word dates in notification emails. Default `America/Chicago` |
| `REMINDERS` | Optional. `off` stops the task, appointment and HR reminder workers on this instance |
| `EMAIL_SYNC` | Optional. `off` stops adding new emails of the shared inboxes to customers' history on this instance |
| `APP_URL` | The website's address, e.g. `https://kouland.com`: invitation and password emails link to `APP_URL/admin/link`. Defaults to the first `CORS_ORIGINS` entry |
| `COOKIE_DOMAIN` | Optional. Leave empty; `kouland.com` would also send the CRM cookie to the website |
| `INTEGRATIONS_KEY` | 64 hex characters (32 random bytes) that encrypt webhook secrets and mailbox tokens. Generate it once (`openssl rand -hex 32`) and keep it: changing it makes every stored secret unreadable (platforms need a new secret, people reconnect their mailbox) |
| `PUBLIC_API_URL` | `https://api.kouland.com`: the API's address as platforms, Twilio, Google and Microsoft reach it (without `/api`) |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` | Twilio account and the company number (`+1…`). See "Phone (Twilio)" below |
| `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET`, `TWILIO_TWIML_APP_SID` | Optional: calls in the browser. See "Calls in the browser" below |
| `SQUARE_ACCESS_TOKEN`, `SQUARE_LOCATION_ID` | Optional: Square payment links for customers. See "Payments (Square)" below |
| `SQUARE_WEBHOOK_SIGNATURE_KEY` | Optional: marks Square payments paid on their own. See "Payments (Square)" below |
| `SQUARE_ENVIRONMENT` | Optional. `sandbox` uses Square's test environment (test cards only); anything else is production |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Workspace mailboxes. See "Email" below |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID` | Microsoft 365 mailboxes. See "Email" below |

`start:api` runs `prisma migrate deploy` before starting, so the tables are created and updated on every deploy.

## First CRM administrator

The CRM (`https://kouland.com/admin`) has no sign-up page. Create the first administrator once, from the **api**
service's console in Railway (not the web one: only the api has `apps/api/dist`). Check first with
`echo $RAILWAY_SERVICE_NAME $RAILWAY_ENVIRONMENT_NAME`. The container has neither `pnpm` nor `node` on its PATH;
Node is under `/mise/installs/node/<version>/bin/node`:

```sh
cd /app/apps/api && $(ls -d /mise/installs/node/*/bin/node | tail -1) dist/cli/create-admin.js
```

If it says a table does not exist, the database has no tables yet; create them, then run it again:

```sh
cd /app/apps/api && $(ls -d /mise/installs/node/*/bin/node | tail -1) node_modules/prisma/build/index.js migrate deploy
```

On your own computer, `pnpm --filter @kouland/api create-admin` does the same with the `DATABASE_URL` in
`apps/api/.env`. It asks for the email, name and password (at least 10 characters). On a server without a terminal, pass
`--email` and `--name` and put the password in `ADMIN_PASSWORD` for that one command. Running it again for the
same email resets that account's password and makes it an administrator. Every other account is then created in
the CRM under **Settings → Accounts**: the person receives an invitation email (through Brevo) and chooses their own
password. Without `BREVO_API_KEY` the CRM shows the administrator the link to pass on instead.

## Platform sync (webhooks)

Nothing to set up on the server besides `INTEGRATIONS_KEY` and `PUBLIC_API_URL`. In the CRM, **Settings → Platform
settings → Integration** on a platform: turn it on, then give its developers the webhook address and the signing
secret (privately). The page shows ready-to-copy code (Node.js, PHP, Python, curl) and the events received.

## Email (Google Workspace and Microsoft 365)

The company's **shared inboxes** (contact@, sales@, support@…) are connected once by an administrator in **Settings →
Emails**, then given to accounts and departments. The **Emails** page lists each inbox; a customer's page shows the
emails with that customer from the inboxes the person may use; and every 2 minutes the API adds new emails with known
customers to their history (the last 30 days when an inbox is first connected). The server needs an OAuth app for
each provider you use:

**Google Workspace** (Google Cloud console, signed in with a Workspace administrator):
1. Create a project, enable the **Gmail API**.
2. OAuth consent screen: user type **Internal** (only the company's accounts; no Google review needed). Scopes:
   `gmail.readonly`, `gmail.send`, `openid`, `email`.
3. Credentials → OAuth client ID → **Web application**. Authorised redirect URI:
   `<PUBLIC_API_URL>/api/email/oauth/google/callback`.
4. Put the client id and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
5. Each shared inbox must be a real Workspace account (a Google Group is not a mailbox). In Settings → Emails, the
   administrator signs in to that account once; nobody else needs its password.

**Microsoft 365** (Microsoft Entra admin center → App registrations → New registration):
1. Supported account types: **this organisation only**. Redirect URI (Web):
   `<PUBLIC_API_URL>/api/email/oauth/microsoft/callback`.
2. Certificates & secrets → new client secret. API permissions → Microsoft Graph, delegated: `Mail.Read`,
   `Mail.Send`, `Mail.Read.Shared`, `Mail.Send.Shared`, `User.Read`, `offline_access` → **Grant admin consent**.
3. Put the application (client) id, the secret value and the directory (tenant) id in `MICROSOFT_CLIENT_ID`,
   `MICROSOFT_CLIENT_SECRET` and `MICROSOFT_TENANT_ID`.
4. A Microsoft 365 **shared mailbox** has no password: in the Exchange admin center give an account **Full access** and
   **Send as** on it, then in Settings → Emails type the shared mailbox's address and sign in with that account.

## Phone (Twilio)

`PHONE_PROVIDER=twilio` (the default). For the company's own FreePBX server, see "Phone (FreePBX)" below.

1. In Twilio, buy or port the company number. Put the Account SID, the Auth Token and the number (`+1…`) in
   `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_PHONE_NUMBER`, and redeploy the API.
2. In the CRM, **Settings → Phone** shows three addresses. In the Twilio console (Phone Numbers → Manage → Active
   numbers → the company number): **A call comes in** = the voice address (HTTP POST), **Call status changes** = the
   status address, **A message comes in** = the SMS address (HTTP POST).
3. On the same CRM page, set the **default number** (reception or a manager's phone) and the ring time.
4. Each employee adds their phone number on **My account**: calls from their customers ring it, and **Call** on a
   customer's page rings it first.

The addresses must match `PUBLIC_API_URL` exactly: Twilio signs each request with the address it called, and the CRM
refuses requests whose signature does not match.

Twilio only calls countries allowed under **Voice → Settings → Geo permissions** (and texts those under Messaging →
Settings → Geo permissions): tick the countries of the default number and of the employees' phones. A trial account
only calls and texts numbers listed under **Phone Numbers → Verified Caller IDs**.

### Calls in the browser (optional)

With these, the CRM open in a browser is a phone: it rings for incoming calls (Answer / Decline, Mute, Hang up) and
**Call** on a customer's page calls from the browser, using the computer's microphone and speakers.

1. Twilio console → **Account → API keys & tokens → Create API key** (type Standard). Put its SID (`SK…`) and secret in
   `TWILIO_API_KEY_SID` and `TWILIO_API_KEY_SECRET`. The secret is shown only once.
2. Twilio console → **Voice → TwiML → TwiML Apps → Create**. **Voice configuration → Request URL** = the
   "TwiML App" address shown on **Settings → Phone** (`<PUBLIC_API_URL>/api/twilio/client`, HTTP POST);
   **Status callback URL** = the "Call status changes" address. Put the App's SID (`AP…`) in `TWILIO_TWIML_APP_SID`.
3. Redeploy the API. **Settings → Phone** shows "Calls in the browser: Connected".
4. Each employee turns on **Calls in this browser** at the bottom of the menu and allows the microphone. It stays on
   in that browser and only rings while a CRM tab is open.

Who rings: a known customer's call rings their employee's phone and browser together, then the default number with
the browsers of everyone who can edit customers (10 phones and browsers at most). Unknown numbers go straight to that
second step.

## Phone (FreePBX)

With `PHONE_PROVIDER=freepbx`, calls go through the company's FreePBX server and the CRM runs them through Asterisk's
REST Interface (ARI): menus, who rings, voicemail, transfers and recordings work as with Twilio and are set in the
CRM. The Twilio numbers can stay at Twilio, connected to FreePBX by a Twilio **Elastic SIP trunk**; texts then stay on
Twilio (`SMS_PROVIDER=twilio`, the default; keep each number's **A message comes in** address as above).

1. **ARI user.** FreePBX → Settings → **Asterisk REST Interface Users**: add a user. Put Asterisk's HTTPS address
   (`https://pbx.example.com:8089`), the user and its password in `FREEPBX_ARI_URL`, `FREEPBX_ARI_USERNAME` and
   `FREEPBX_ARI_PASSWORD`. The API must reach that port: allow the API's address in the PBX firewall. For a PBX on a
   private network, use a Cloudflare Tunnel on the PBX pointing to `http://127.0.0.1:8088`, protect its address with
   Cloudflare Access (a policy with the action **Service Auth** and one service token), and set `FREEPBX_ARI_URL` to it
   and the token in `FREEPBX_ACCESS_CLIENT_ID` and `FREEPBX_ACCESS_CLIENT_SECRET`. A tunnel does not carry call audio.
2. **Trunk.** Connections → Trunks: the Twilio SIP trunk. Set `FREEPBX_TRUNK_DIAL` to how Asterisk calls a number
   through it, e.g. `PJSIP/{number}@twilio` (the trunk's name in FreePBX). Twilio only lets the trunk show its own
   numbers, so phones rung outside the PBX show the business number called.
3. **Dialplan.** Admin → Config Edit → `extensions_custom.conf`: add the lines shown on **Settings → Phone** (context
   `kouland-crm-in`), then **Apply Config**. Admin → **Custom Destinations**: add `kouland-crm-in,s,1`, and point each
   **Inbound Route** (one per number) to it.
4. **Extensions.** Applications → Extensions: one PJSIP extension per person. In the CRM, Settings → Accounts → edit
   the person → **Phone extension**: its number and its secret.
5. **Recordings.** Admin → System Recordings: record or upload the menu ("For sales, press 1…"), the recording notice
   and, if wanted, the platform menu of each number with several platforms. Enter their names on **Settings → Phone →
   Recordings** (and on the number). Empty boxes use Asterisk's own English messages where there are some.
6. Set `PHONE_PROVIDER=freepbx` and redeploy the API. **Settings → Phone** shows "FreePBX: Connected".

### Calls in the browser (FreePBX)

On each extension, turn on **WebRTC** (Advanced → Enable WebRTC defaults), and make sure Asterisk's HTTPS server has
a real certificate (Settings → Certificate Management). Set `FREEPBX_WSS_URL` (e.g. `wss://pbx.example.com:8089/ws`)
and `FREEPBX_SIP_DOMAIN` (`pbx.example.com`) and redeploy. People with an extension then turn on **Calls in this
browser**; the CRM signs in as their extension, rings with it (with their desk phone or mobile app on the same
extension), and answers by itself the PBX's call when they click **Call**.

**Behind a Cloudflare Tunnel** (no open ports on the office router): add a second published route on the tunnel,
`phone.example.com` with path `^/ws$` to `http://127.0.0.1:8088`, with no Access application on it (browsers can't
send the service token; the extension secret protects it, and the path keeps ARI out). Then
`FREEPBX_WSS_URL=wss://phone.example.com/ws`. The tunnel carries signalling only, so the audio needs a relay: create a
key in Cloudflare → Realtime → TURN Server and set `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_KEY_SECRET` (the
`k1…` secret, shown once). The browser then gets 48-hour TURN credentials with its phone settings. On the PBX, set a
STUN server (Settings → Asterisk SIP Settings → STUN Server Address `stun.cloudflare.com:3478`) so Asterisk offers its
public address to the relay. Without the TURN key the browser gets STUN only, which needs the RTP ports open.

Calls in progress are run from the API's memory: if the API restarts during a call, that call stays on the PBX without
the CRM (it is not recorded as finished).

## Payments (Square)

**Payments** in the menu needs the **Payments** access (Settings → Accounts; administrators always have it). Without
Square, payments are recorded by hand: money received from customers, money to collect later, and payments to
employees outside payroll (those also need HR access). With Square, customers can also be sent a payment link and pay
online by card.

1. In the [Square Developer Dashboard](https://developer.squareup.com/apps), create an application. On its
   **Credentials** page, copy the **Production access token** into `SQUARE_ACCESS_TOKEN`. On **Locations**, copy the ID
   of the location that receives the money into `SQUARE_LOCATION_ID`. Redeploy the API.
2. Same application → **Webhooks → Subscriptions → Add subscription**: URL = `<PUBLIC_API_URL>/api/webhooks/square`
   (also shown on the Payments screen to administrators until it is set up), events `payment.created` and
   `payment.updated`. Copy the subscription's **Signature key** into `SQUARE_WEBHOOK_SIGNATURE_KEY` and redeploy.

The URL must match `PUBLIC_API_URL` exactly: Square signs each event with it, and the CRM refuses events whose
signature does not match. Without the webhook, **Check Square** on a payment asks Square whether it was paid.

To try it first, use the **Sandbox** access token and location with `SQUARE_ENVIRONMENT=sandbox` (and a sandbox
webhook subscription); sandbox links only take Square's test cards.

Square cannot send money to a person, so payments to employees are always recorded by hand ("Square" is one of the
methods, for a payment made in Square Payroll).

## GitHub

**GitHub** in the menu needs the **GitHub** access (Settings → Accounts; administrators always have it): View sees
the repositories, View, edit and delete also creates repositories and links them to platforms. Administrators connect
organizations in **Settings → GitHub**. The CRM works through Kouland's own GitHub App, never personal tokens.

**Set up GitHub (once).** Needs `INTEGRATIONS_KEY` on the API server: the App's key is stored encrypted with it.

1. In the CRM, **Settings → GitHub → Set up GitHub**. Choose who owns the App: an organization (recommended; you must
   be one of its owners) or your own GitHub account. GitHub opens with the App filled in: name, addresses,
   permissions, events, and installable on any account. Change the name if GitHub says it is taken, then
   **Create GitHub App**. You come back to the CRM and GitHub is set up. Finish within an hour.
2. **Add organization**, as many times as needed: GitHub asks which account and which repositories the App may use,
   then brings you back and the organization is added. If an owner of the organization must approve first, use
   **Check again on GitHub** once they have.

The App is shared by every workspace of the CRM; each workspace connects its own organizations. **Disconnect the App**
(Settings → GitHub) forgets it, only when no other workspace still uses it; delete the App on GitHub too if it is no
longer needed. If `INTEGRATIONS_KEY` changes, the stored key can no longer be read: set GitHub up again.

GitHub only sends its events to a public https address. When the App is created from a computer without one
(`PUBLIC_API_URL` on localhost), it has no webhook: use **Check again on GitHub** to pick up changes.

**Or by hand**, with the server's variables (they win over an App set up in the CRM):

1. On GitHub, open the organization that will own the App → **Settings → Developer settings → GitHub Apps → New GitHub
   App**. Name it (its name in the address, e.g. `kouland-crm`, goes into `GITHUB_APP_SLUG`).
   - **Homepage URL**: the CRM's address.
   - **Setup URL**: `<PUBLIC_API_URL>/api/github/installed`, and tick **Redirect on update**.
   - **Webhook**: active, URL `<PUBLIC_API_URL>/api/webhooks/github`, and a long random **secret**, also put in
     `GITHUB_WEBHOOK_SECRET`. Both addresses are shown in Settings → GitHub.
   - **Repository permissions**: Administration read and write, Issues read and write, Pull requests read-only,
     Metadata read-only. **Organization permissions**: Members read and write, Administration read-only.
   - **Subscribe to events**: Issues, Pull request, Member, Organization.
   - **Where can this GitHub App be installed?**: Any account.
2. Create it. On its page, copy the **App ID** into `GITHUB_APP_ID`, then **Generate a private key**: open the `.pem`
   file and paste it into `GITHUB_APP_PRIVATE_KEY` (Railway keeps line breaks; elsewhere write them as `\n`).
   Redeploy the API, then **Add organization** as above.

GitHub creates organizations only on its own site (**Create organization** opens it); then add it as above. Removing
an organization in the CRM does not uninstall the App: do that on GitHub (**Access on GitHub**). Every action, and
GitHub's own changes (suspended, uninstalled), are listed in Settings → GitHub → Record.

## Website variables (`kouland.com`), set **before** the build

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_API_URL` | `https://api.kouland.com/api` |
| `NEXT_PUBLIC_SITE_URL` | `https://kouland.com` |

These are written into the site when it is built: after changing one, redeploy (rebuild), a restart is not enough.

### The CRM on its own address (`crm.…`)

Add `crm.kouland.com` as a second custom domain of the web service, with the DNS record the host shows. Any page
opened on an address starting with `crm.` goes to the CRM (`/admin`). Set `APP_URL=https://crm.kouland.com` on the API
so emails link there. The browser must reach the API on the same site: either `/backend` forwarding or
`api.kouland.com` with `https://crm.kouland.com` added to `CORS_ORIGINS`.

## After deploying

1. `https://api.kouland.com/api/health` answers `{"status":"ok"}` (this also checks the database connection).
2. `https://kouland.com` redirects to `/en` and shows the site.
3. Send a message from the contact page and check that it reaches `contact@koulandtechnology.com`.
4. `https://kouland.com/admin` shows the CRM sign-in page; sign in with the administrator created above.

## Staging on Railway addresses only (`*.up.railway.app`)

To test a branch like production without touching it, create a second Railway environment (environment menu →
**New Environment** → duplicate `production`, name it `staging`). In `staging`:

1. In each service's **Settings**, connect the branch to test (for example `m2-crm-foundation`). Never change the
   branch of the `production` environment.
2. Add a PostgreSQL database to `staging` and point the api's `DATABASE_URL` at it, never at production's.
3. Generate a public domain for the web service (Settings → Networking). The api does not need a public domain.
4. Set the variables below, then redeploy both services.

Browsers treat two `*.up.railway.app` addresses as two unrelated sites (`up.railway.app` is a public suffix), so a
CRM sign-in cookie set by the api's address would never be sent. On staging the website therefore forwards
`/backend/*` to the api over Railway's private network, and the browser only talks to the website's address.

| Service | Variable | Value |
|---|---|---|
| web | `API_PROXY_TARGET` | `http://<api private domain>:8080`, e.g. `http://koulandapi.railway.internal:8080` (no `/api`). Get the domain with `echo $RAILWAY_PRIVATE_DOMAIN` in the api's console, or from its Settings → Networking. Type it in: a `${{service.VAR}}` reference resolves to nothing when the service name does not match exactly |
| web | `NEXT_PUBLIC_API_URL` | `/backend/api` |
| web | `NEXT_PUBLIC_SITE_URL` | the web service's `https://….up.railway.app` address |
| api | `DATABASE_URL` | the staging database's `DATABASE_URL` |
| api | `PORT` | `8080` (fixed, so the web service can reach it at a known port) |
| api | `TRUST_PROXY` | `2` (Railway's proxy, then the website forwarding) |
| api | `COOKIE_SECURE` | `true` (the forwarded request reaches the api over plain HTTP inside Railway) |
| api | `CORS_ORIGINS` | the web address (not used by the forwarding, but keeps direct calls working) |
| api | `BREVO_API_KEY` | leave empty: staging only logs emails; invitations then show the link to copy |
| api | `APP_URL` | the web address (invitation links point to it) |
| api | `PUBLIC_API_URL` | the web address followed by `/backend`, e.g. `https://koulandweb-staging.up.railway.app/backend` (webhooks, Twilio and mailbox sign-in returns go through the website's forwarding) |
| api | `INTEGRATIONS_KEY` | its own 64 hex characters (not production's) |

All `web` values are read during the build: change them, then redeploy. The api's start command must stay
`pnpm run start:api` (Settings → Deploy → Custom Start Command empty or set to that): it creates the tables before
starting. Then create the first administrator from the **api** service's console (see "First CRM administrator")
and sign in at `<web address>/admin`.

Check the forwarding from the **web** service's console; it should print the address, then `{"status":"ok"}`:

```sh
echo $API_PROXY_TARGET; $(ls -d /mise/installs/node/*/bin/node | tail -1) -e "fetch(process.env.API_PROXY_TARGET+'/api/health').then(r=>r.text()).then(console.log,e=>console.error(e.cause||e))"
```

`http://:` or `undefined` means `API_PROXY_TARGET` is empty; `ENOTFOUND` a wrong private domain; `ECONNREFUSED`
that the api is not running on that port.
