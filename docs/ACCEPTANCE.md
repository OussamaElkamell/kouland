# Acceptance review (Milestone 5)

Each acceptance criterion of the Technical Implementation Document (section 12), with how it was checked. The
end-to-end tests are in `e2e/tests/` and run with `pnpm e2e` (23 tests, desktop and phone sizes, on a database built
from every migration). Unit tests run with `pnpm test`.

| # | Criterion | Status | Evidence |
|---|---|---|---|
| 1 | The public website works on desktop and mobile and presents the company and selected platforms | Met | `01-website`: home in en/fr/es, every main page, not-found page, security headers. `04-mobile`: every page fits a phone screen with no sideways scrolling, the phone menu works, no browser errors |
| 2 | Authorized users can log in and access only the functions permitted to them | Met | `setup` (administrator sign-in), `03-permissions`: an invited employee with "Customers: view" on one platform sees only that menu item and that platform's customers, cannot create, gets the "administrators only" notice on settings, and the API refuses (403/404) sales, tickets, accounts, recruitment, HR and emails. Wrong password refused. Unit tests of the access guard |
| 3 | Staff can create and update customers, companies, prospects, opportunities, tickets, tasks and appointments | Met | `02-crm`: person and company customers with a contact, edit, note; opportunity through the pipeline to won; website ticket assigned and moved, urgent ticket created; overdue task and upcoming appointment |
| 4 | Administrators can add and configure a platform without changing code | Met | `02-crm`: a new platform is added from Settings and immediately appears in the menu, the customer form, the opportunity form and the ticket form |
| 5 | The CRM can synchronize the agreed data from each connected platform | Met, per the agreed design | Agreed on 2026-11-23: platforms push customers and events to a signed webhook (decisions 27–29). `02-crm`: integration turned on, a signed `customer.upsert` creates the customer, a signed `event` is added to their history, an unsigned call is refused |
| 6 | The CRM avoids duplicate customers when reliable identifiers exist | Met | `02-crm`: the same event sent twice is answered `DUPLICATE` and only one customer exists. Matching by the platform's id, then email, then phone (unit tests in `platform-sync.spec.ts`) |
| 7 | The dashboard shows basic statistics, recent activity, urgent tasks and upcoming appointments | Met | `02-crm`: the urgent ticket, the overdue task and the next appointment appear on the dashboard |
| 8 | Approved email accounts and Twilio phone work within the agreed scope | Met in code; live use needs the client's accounts | Shared inboxes, sending, history sync: 34 integration checks against a stand-in mail provider. Twilio routing, signatures, browser calls: 24 checks plus a live call on staging (the browser reached Twilio). Still to do by the client: Google Workspace or Microsoft 365 app keys (DEPLOY.md → Email) and upgrading the Twilio account and allowing the countries called (DEPLOY.md → Phone) |
| 9 | Basic notifications are delivered for the agreed events | Met | `02-crm`: the website ticket shows in the administrator's bell. Assignments, reminders, missed calls, new SMS, time off and payslips notify the right people (integration checks); assignments and reminders are also emailed through Brevo |
| 10 | Excluded features are not first-version deliverables | Met | No AI, workflow automation, advanced reporting, call recording, voicemail or transcription. Browser calling was added at the client's request on 2026-11-28 (decision 33) |

## Added at the client's request during the project

Outside the original documents, each confirmed in writing in the conversation and recorded in
[ARCHITECTURE.md](ARCHITECTURE.md): careers form (decision 12), calls in the browser (33), shared company inboxes
and the Emails permission (34), Recruitment (35), HR for Kouland's employees with time off and payroll records (36).
Recruitment and HR are covered by `02-crm` and their own integration checks (22 and 43).

## Fixed during Milestone 5

- Security headers: the website and CRM can no longer be framed by other sites (clickjacking), pages send `nosniff`
  and a referrer policy, browsers are told to keep HTTPS, and neither the website nor the API announces its server
  software. Covered by `01-website`.

## Known limits of the first version

- Payroll records do not calculate or file taxes: amounts are entered by HR (decision 36).
- The careers page has a general application; job listings were not chosen.
- Contact form messages are emailed to the contact inbox and kept in the database; they are not listed in the CRM.
- A browser rings for calls only while a CRM tab is open.
