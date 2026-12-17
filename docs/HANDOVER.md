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

Full guides: [administrators](hr/ADMIN-GUIDE.md), [employees](hr/EMPLOYEE-GUIDE.md), [API and tests](hr/API-AND-TESTS.md).

HR → **Overview**, filtered by dates, department or employee, shows headcount, pay runs (Payroll access), today's attendance (Attendance access), time off
and what is waiting for a decision. The main Dashboard shows the same kind of cards and charts for customers, sales,
tickets and tasks, each only for people with access to that area.

1. HR → Settings: the **company address, phone and employer tax ID** (printed on paystubs: fill them in before the
   first pay run is finalized), the employee ID prefix (EMP- by default) and the weekly work schedules.
2. HR → Time off → Types of time off: create PTO, sick leave, unpaid leave… with days a year.
3. HR → Add employee: legal name, job, manager, work arrangement (office, remote, hybrid), schedule, payroll tax
   jurisdiction and their CRM account (this gives them My HR). Each employee gets an ID automatically.
4. On the employee's page: photo, **Put on leave / Suspend / Terminate / Reactivate** (with date and reason), **Change
   pay** (dated), pay details (payment method, bank account stored encrypted, W-4), and the employment history.
   Every change is kept; nothing in the history is ever edited.
5. Access: **HR** covers records, time off and schedules; **Payroll** covers salaries, bank and tax details and pay
   runs. Payroll "view and edit" prepares pay runs; only Payroll "view, edit and delete" (and administrators) can
   approve and finalize them. Settings → Departments: a department head sees the department on My HR and decides its time off.
6. Time off: employees ask on My HR; their manager, their department head or HR decides.
7. Attendance: employees clock in and out, and start and end meals and breaks, on My HR. Each time needs a live photo;
   the time is the server's. HR → Attendance shows who is working now, past days, corrections to decide and **Work
   locations** (times recorded elsewhere are marked, not refused). Managers see their team from My HR. Recorded times
   are never edited: a correction replaces them and keeps the originals. Access: the **Attendance** area (people who
   had HR got the same level).
8. Payroll: HR → Payroll → New pay run for each period. The CRM imports approved hours, salaries and recurring items
   and calculates federal and California taxes (and your own rules for other places, in **Payroll settings**). Check
   and adjust the payslips, then someone other than the preparer **Approves** and **Finalizes**. A finalized run is
   locked: fix it with a **Correction run**. Employees see payslips and year-to-date totals on My HR; **Export CSV**
   is for the accountant. The built-in tax tables must be updated each year.
   Finalizing also makes the **PDF paystub** (US Letter and A4), which the employee opens, downloads or prints from
   My HR → Pay. A correction makes a new version; earlier ones stay. HR → Payroll → **Reimbursements** lists what
   employees spent for the company: an approved request goes into their next pay run, without taxes.
9. Timesheets: HR → Settings sets the workweek start, the pay period anchor, **break rules** and **overtime rules**
   (built in: US federal, CA, AK, NV, CO; add your own for other countries, or customize a built-in one). Employees
   send their timesheet from My HR when the period ends; managers approve it in HR → Attendance → **Timesheets**; HR
   can approve anyone and reopen. Only approved hours (with overtime and double time) go into a new pay run.
10. Announcements: HR → **Announcements** publishes news on My HR, for everyone or one department.
11. Reports: HR → **Reports** gives attendance, timesheets and payroll as PDF or CSV. Managers get their team's, without pay.
12. Notifications: HR → Settings chooses, per event, the CRM bell, email and text message. Texts are off at first, and only
    go to employees who turned them on in My HR.
13. Privacy: employees accept the **privacy notice** before their first clock-in. HR → Settings also sets how long photos
    and former employees' documents are kept (forever until you choose). HR → **Audit log** shows who saw or changed what.

## When someone leaves

- Settings → Accounts: untick **Active**. They are signed out everywhere and cannot sign in.
- HR: **Terminate** on their page, with the last day (keeps their records and history). Delete the record only on an erasure request.
- Recruitment: **Delete** removes an application and its CV for good, for erasure requests.

## Getting help with the code

The repository's `README.md` explains how to run it, `docs/ARCHITECTURE.md` lists every design decision, and
`pnpm e2e` checks the main workflows end to end before a release.
