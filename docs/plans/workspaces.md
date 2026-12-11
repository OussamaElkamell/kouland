# Workspaces: several businesses in one account

Agreed with the client on 2026-12-05. Each workspace is a separate business with its own data. Twilio stays; a
`PHONE_PROVIDER` variable chooses `twilio` (default) or `freepbx`.

## Decisions

- **Platforms belong to a workspace.** Kouland's current data becomes the first workspace, "Kouland Technology", with
  its five platforms.
- **Only account owners create workspaces.** A new account-level flag, Owner, above workspace administrators: owners
  create workspaces, see and administer all of them, and choose their administrators. The administrators of the
  existing CRM become owners when this is installed.
- **Website forms ask for the platform.** Contact, support and careers forms require the visitor to choose the
  platform the request is about (or "Other"); the request goes to the workspace that owns that platform. "Other" goes
  to the primary workspace.
- **FreePBX is built now** and tested against a stand-in; live once the client's FreePBX is ready.

## Design

### Data
- `Workspace` (name, slug, time zone, currency, primary flag, onboarding state).
- `WorkspaceMember` (workspace, user, role ADMIN/MANAGER/EMPLOYEE, all platforms) with `MemberPermission` and
  `MemberPlatform`. Role, permissions and platforms move from the account to the membership, so one person can be an
  administrator in one business and an employee in another.
- `User` keeps what belongs to the person: email, name, password, language, phone, active, `isOwner`.
- Every business table gets `workspaceId`: platforms, customers, contacts, opportunities, history, departments,
  tickets, tasks, appointments, notifications, platform events, inboxes, calls, SMS, settings, employees, time off,
  pay runs, payments, applications, contact messages. Child rows (contacts' platforms, ticket updates, payslips…)
  follow their parent.
- Names that were unique company-wide become unique per workspace (platform name and slug, department, time-off
  type, settings key, an account's employee record).

### Isolation
- Each browser tab is pinned to one workspace and sends it with every request (`X-Workspace`); the API checks the
  account is a member (owners: any workspace) and loads that membership's role, permissions and platforms.
- Every query runs inside the request's workspace. A database layer adds the workspace to every read, change and
  delete of a business table, and refuses a write into another workspace, so a forgotten filter cannot leak data.
- Background work (reminders, email sync, webhooks from platforms, Twilio, mailbox sign-in) runs explicitly inside
  the workspace the record or number belongs to.

### Screens
- Workspace switcher at the top of the sidebar (name and logo initials); the account's workspaces, plus
  **New workspace** for owners.
- **Owner → Workspaces**: list, create, rename, archive.
- **Onboarding** for a new workspace (administrator's first visit): business name and details, time zone and
  currency, platforms, departments, invite the team, phone number, inboxes; each step can be skipped and resumed.
- Settings → Accounts manages the workspace's members: invite (new or existing account), role, permissions,
  platforms, departments.
- Links in emails carry the workspace, so they open in the right one.

### Phone
- `PHONE_PROVIDER=twilio|freepbx` on the API.
- Numbers per workspace (and optionally per platform): Settings → Phone → Numbers. An incoming call is routed by the
  number called to its workspace (and platform).
- FreePBX: Asterisk ARI for incoming routing, click-to-call, transfer and call records; WebRTC (SIP over WSS) in the
  browser; SMS through VoIP.ms's API.

## Stages

1. Workspace data model, migration of the existing data, API scoping, switcher, owner screen, onboarding, members.
   **Built** (migration `20261205100000_workspaces`, not yet run on a database).
2. Website forms routed by platform. **Built** (migration `20261205110000_contact_platform`).
   - Contact and support forms require a platform or "Other"; "Other" goes to the primary workspace.
   - Careers keeps the website's own areas (host, route, …, company). An area goes to the workspace of the active
     platform whose address is `<area>`, `kouland<area>` or `kouland-<area>`; "company" or no match goes to the
     primary workspace.
   - Contact emails still go to CONTACT_INBOX_EMAIL, with the workspace and platform in the subject and body.
3. `PHONE_PROVIDER` and numbers per workspace and platform (Twilio). **Built** (migration `20261205120000_phone_numbers`).
   - Twilio webhooks find the workspace by the number called (`To`); numbers not set up go to the primary workspace.
   - Each number in Twilio needs the same voice, status and SMS addresses (shown in Settings → Phone).
   - Outgoing calls and texts show the number of the customer's platform (a number of that platform alone first),
     else the workspace's default number, else TWILIO_PHONE_NUMBER.
4. FreePBX provider. **Built** (migration `20261209100000_freepbx`); tested against a stand-in Asterisk, not yet a
   real PBX. Decisions (2026-12-09): keep the Twilio numbers on a Twilio Elastic SIP trunk into FreePBX; texts stay on
   Twilio (`SMS_PROVIDER=twilio`), so VoIP.ms is not used for now; the CRM runs the calls (ARI); prompts are FreePBX
   System Recordings chosen in the CRM; one extension per account, set by an administrator.
   - Incoming: the dialplan hands calls to the Stasis app with the number called. Recording notice, platform menu
     (the number's recording), department menu (recording), then the same ring steps as Twilio (extensions and phones
     together; outside phones show the business number), then voicemail (stored on the PBX, streamed to the CRM).
   - Click-to-call rings the employee's extension (else their phone), then the customer through the trunk. In the
     browser, the CRM signs in as the extension (SIP.js over WSS) and answers the PBX's call by itself
     (`X-Kouland-Outgoing` header). Transfers: hold message and music in the call's bridge while the route rings;
     nobody in time rings the transferrer back, then voicemail. Phones rung for a transfer are not asked to press 1.
   - Calls in progress live in the API's memory: an API restart leaves them to the PBX.
