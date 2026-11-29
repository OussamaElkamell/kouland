# Handover: running the Kouland CRM

For the administrators of the CRM at `https://kouland.com/admin`. Technical setup is in [DEPLOY.md](../DEPLOY.md)
and releases in [RELEASE.md](RELEASE.md).

## First day

1. **Sign in** with the administrator account created at installation.
2. **Platforms** (Settings → Platform settings): check KoulandHost, KoulandRoute, KoulandBot, KoulandEvent and
   KoulandTech exist with their colours. A new platform added here appears everywhere at once.
3. **Departments** (Settings → Departments): the teams tickets go to, and that shared inboxes and HR use.
4. **Accounts** (Settings → Accounts): invite each person. Choose their role, what they may do in each area
   (Customers, Sales, Tickets, Tasks & appointments, Emails, Recruitment, HR: none, view, view and edit, or also
   delete), which platforms they work on, and their departments. They receive an email to choose their password.
   Recruitment and HR are off for everyone until you give them, because they hold personal data.

## Daily use

| Where | What for |
|---|---|
| Dashboard | Numbers, urgent tickets, overdue tasks, the next 7 days, recent activity; filter by platform |
| Customers | People and companies, their contacts, platforms, history (notes, emails, calls, SMS, platform events) |
| Sales | Opportunities through the pipeline, proposals |
| Tickets | Requests from staff and from the website's **Report an issue** page |
| Tasks & appointments | With reminders by notification and email |
| Recruitment | Applications from the website's careers page: status, recruiter, notes, CV |
| HR | Employees, time off, payroll records |
| My HR | Each linked employee's own record, time off and payslips |
| Emails | The company's shared inboxes |
| Phone | Calls and SMS on the company number |
| The bell | Notifications; the important ones are also emailed |

## Connecting the outside services

- **Platforms** (Settings → Platform settings → Integration): turn it on and give the platform's developers the
  webhook address and secret. The page shows ready-made code and the events received.
- **Emails** (Settings → Emails): once the server has the Google or Microsoft keys, connect each shared inbox
  (contact@, support@…) and choose which departments and accounts use it.
- **Phone** (Settings → Phone): the company number, the default number that rings when nobody else answers, and
  calls in the browser. Each employee adds their phone on My account, or turns on **Calls in this browser**.

## HR in short

1. HR → Time off → Types of time off: create PTO, sick leave, unpaid leave… with days a year.
2. HR → Add employee: job, manager, pay, and their CRM account (this gives them My HR).
3. Time off: employees ask on My HR, their manager (or HR) decides.
4. Payroll: HR → Payroll → New pay run for each period, check the payslips, add deductions, **Finalize**. Employees
   see their payslips on My HR; **Export CSV** is for the accountant or payroll provider. The CRM does not calculate
   taxes.

## When someone leaves

- Settings → Accounts: untick **Active**. They are signed out everywhere and cannot sign in.
- HR: set their status to **Former employee** (keeps their records). Delete the record only on an erasure request.
- Recruitment: **Delete** removes an application and its CV for good, for erasure requests.

## Getting help with the code

The repository's `README.md` explains how to run it, `docs/ARCHITECTURE.md` lists every design decision, and
`pnpm e2e` checks the main workflows end to end before a release.
