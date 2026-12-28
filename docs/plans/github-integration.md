# GitHub integration

Agreed with the client on 2026-12-04, put on hold, and started on 2026-12-20. Built in three stages:

| Stage | Scope (numbers below) | State |
|---|---|---|
| 1 | Connection (1), repositories (2), permissions (6), record (7) | Built 2026-12-20 |
| 2 | People (3), leaving (4), GitHub usernames on accounts (8) | Next |
| 3 | Tickets ↔ issues (5) | After stage 2 |

## Decisions taken

- A **GitHub App** (not personal tokens), installed on one or more organizations.
- **All** actions below are in scope.
- The App is **registered from the CRM** (GitHub's manifest flow, added 2026-12-21): no variables to copy. One App
  for the whole CRM, installable on any account, so any number of organizations connect to it.
- **Removing someone from GitHub always asks first**, including when a CRM account is deactivated.

## Scope

1. **Connection** (administrators): Settings → GitHub. Install the App on one or more organizations. A **Create
   organization** button opens github.com's own page (GitHub's API cannot create organizations on github.com); the
   admin then installs the App on it. Repositories can be linked to platforms (never hardcoded).
2. **Repositories**: list per organization, filter by platform; create a repository (name, description,
   private/public, optional template) and link it to a platform.
3. **People**: invite a collaborator to a repository (username + role read/triage/write/maintain/admin); invite to an
   organization (email or username, member/owner, optional teams); list and cancel pending invitations; remove from a
   repository or organization behind a confirmation.
4. **Leaving**: deactivating a CRM account linked to a GitHub username asks "Also remove @name from these GitHub
   organizations?" listing each one. Nothing is removed without that yes.
5. **Tickets ↔ issues**: **Send to GitHub** on a ticket (repository suggested from the ticket's platform) creates an
   issue linking back to the CRM. GitHub's signed webhook updates the ticket: issue closed or linked PR merged →
   ticket Resolved; history shows the issue/PR links; the assignee is notified.
6. **Permissions**: new **GITHUB** area. View: repositories, members, linked issues. Edit: send tickets, invite
   repository collaborators. Manage: create repositories, invite to organizations, remove access. Admins have all and
   alone connect the App.
7. **Record**: every GitHub action logged with who and when, shown on Settings → GitHub.
8. **Accounts**: optional GitHub username per CRM account.

## GitHub App permissions needed

Repository: Administration (write), Issues (write), Pull requests (read), Metadata (read).
Organization: Members (write), Administration (read).
Webhook events: issues, pull_request, installation, installation_repositories, member, organization.

## Client setup

In DEPLOY.md, "GitHub".

## How stage 1 works

- **Set up GitHub** posts a manifest (addresses, permissions, events, `public`) to GitHub's new-App page with a signed
  `state` (administrator, workspace, one hour). GitHub returns to `/api/github/app-created` with a one-time code, which
  goes on to Settings → GitHub; the page exchanges it (`POST /app-manifests/{code}/conversions`) as that same
  administrator. The App's id and slug, and its key and webhook secret encrypted with INTEGRATIONS_KEY, are kept in
  `github_app` (one row, shared by all workspaces). GITHUB_APP_* variables, when set, win.

- The CRM signs in as the App (a 9-minute RS256 token from its private key), then uses an installation token (kept
  until 5 minutes before it expires) for each organization.
- Installations belong to one workspace (`github_installations`). GitHub sends the browser back to
  `/api/github/installed`, which goes on to Settings → GitHub in the workspace named in `state`; the page then adds the
  installation (administrators only, after GitHub confirms it exists, never one another workspace has).
- Repositories are read live from GitHub, not copied. Only their platform links are stored (`github_repo_links`).
  Accounts limited to some platforms do not see repositories linked to other platforms.
- GitHub's `installation` events (deleted, suspend, unsuspend) and `installation_repositories` (removed) are applied;
  the webhook is checked with `X-Hub-Signature-256`.

## Notes

- The App acts with its own rights; the CRM's GitHub permission area is what limits people.
- Organization invitations may use paid seats.
- Testing as for email: checks against a stand-in GitHub, an end-to-end test, then a live check on staging.
