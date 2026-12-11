# Planned: GitHub integration (not built)

Agreed with the client on 2026-12-04 and put on hold at their request. Nothing is coded yet; start only when the client
says so.

## Decisions taken

- A **GitHub App** (not personal tokens), installed on one or more organizations.
- **All** actions below are in scope.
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

## Client setup (to document in DEPLOY.md when built)

Create the App under the organization, generate its private key, set `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`,
`GITHUB_WEBHOOK_SECRET` (and the App's slug for the install link) on the API service.

## Notes

- The App acts with its own rights; the CRM's GitHub permission area is what limits people.
- Organization invitations may use paid seats.
- Testing as for email: checks against a stand-in GitHub, an end-to-end test, then a live check on staging.
