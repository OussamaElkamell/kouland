# HR: API and testing notes

For developers. The schemas in `packages/contracts/src/crm/` (`hr*.ts`, `attendance.ts`, `timesheets.ts`,
`payroll.ts`, `portal.ts`) are the exact request and response shapes; `packages/api-client` has a typed method for each route.

## Basics

- Prefix `/api`. JSON, except photos, files and reports. Session cookie from `POST /api/auth/login`.
- Header `X-Workspace: <id>` chooses the workspace. Every HR table belongs to one and is filtered by it.
- Errors: `{ statusCode, message, fieldErrors? }`. Codes in `fieldErrors` are translated by the web app.
- Access below is the area and lowest level. "Team" also allows the manager and the department head, for their people only.

## Routes

| Routes | Access |
|---|---|
| `GET/PATCH /hr/me`, `/hr/me/photo`, `/hr/me/team/:id/photo`, `POST /hr/me/time-off`, `PUT /hr/me/sms-alerts` | The employee |
| `GET/POST /hr/me/attendance`, `GET …/days`, `POST …/privacy-notice`, `POST …/corrections`, `…/corrections/:id/cancel` | The employee |
| `GET /hr/me/timesheet`, `POST …/submit`, `GET /hr/me/ytd`, `/hr/me/salary-history`, `/hr/me/announcements`, `/hr/me/reimbursements` | The employee |
| `GET /hr/payslips/:id`, `GET /hr/payslips/:id/pdf` | The employee (finalized) or Payroll view |
| `GET /hr/dashboard` | HR view; attendance and pay parts need their own area |
| `GET /hr/reports/options`, `GET /hr/reports/:kind` | Attendance view or team; payroll needs Payroll view |
| `GET /hr/audit` | HR full; pay entries need Payroll view |
| `/hr/employees…`, `/hr/leave…`, `/hr/schedules…`, `/hr/announcements…` | HR view, edit, or full to delete |
| `POST /hr/leave/:id/decision` | HR edit or team |
| `/hr/employees/:id/pay`, `/pay-details`, `/pay-items`, `/ytd`, `/payslips` | Payroll view or edit |
| `GET/PUT /hr/settings` | HR view, edit; retention fields need HR full |
| `/hr/attendance/board`, `/days`, `/events/:id/photo`, `/corrections…` | Attendance or team |
| `/hr/attendance/locations…`, `/hr/break-policies…`, `/hr/overtime-rules…` | Attendance view, edit, or full to delete |
| `/hr/timesheets…` | Attendance or team; reopen needs Attendance edit |
| `/hr/pay-runs…`, `/hr/pay-item-types…`, `/hr/reimbursements…` | Payroll view or edit; approve, finalize and delete need full |
| `/hr/tax-rules…` | Payroll view; changes need full |

**Dashboard** query: `from`, `to` (at most 93 days, this month by default), `departmentId`, `employeeId`.

**Reports**: `kind` is `attendance`, `timesheets` or `payroll`. Query: `from`, `to`, `departmentId`, `employeeId`,
`format` (`json`, `csv`, `pdf`) and `size` (`letter`, `a4`). CSV is UTF-8 with a byte order mark; cells that a
spreadsheet would run as a formula are neutralized. CSV and PDF downloads are audited.

**Punch** (`POST /hr/me/attendance`, multipart): `kind`, the photo as `file`, optional `latitude`, `longitude`,
`accuracy`. Refused until the current privacy notice is accepted. The server sets the time.

## Notifications and timed work

- `hr-alerts.service.ts` decides who hears what; `notifications.service.ts` sends it to the channels chosen in HR
  settings. `hrAlertText` in contracts writes the sentence for the bell, email and text in the reader's language.
- `hr-alerts.worker.ts` runs every 5 minutes (`HR_ALERTS_EVERY_MS` to change it, `REMINDERS=off` to stop it). Rows in
  `hr_alerts_sent` make sure that an alert goes out once, also with several API instances.
- Retention runs once a day in the same worker.
- Email needs the Brevo variables, texts the Twilio ones. Without them only the CRM bell works.

## Testing

| What | Command |
|---|---|
| Types | `pnpm typecheck` |
| Unit and API tests (no database needed) | `pnpm test` |
| Main workflows in a browser | `pnpm e2e` |

Covered by the unit tests: tax, overtime and timesheet calculations, attendance rules, access and workspace separation.

**A test API must never use real keys**: HR emails are on by default, so a local `.env` with the real Brevo key would
write to real people. Start it with made-up keys against a throwaway database.

Check by hand after a change to HR:

1. Clock in as a new employee on a phone: notice, camera, photo, then the bell and the manager's live board.
2. Ask for a correction and decide it as the manager. The original time is still shown.
3. Approve a timesheet, prepare, approve and finalize a pay run, open the PDF paystub.
4. Reports as an administrator and as a manager: the manager sees only the team and no payroll.
5. Sign in without Payroll access: no amounts on the overview, in the audit log or in reports.

## Maintenance

- Each January: update the tax tables (`apps/api/src/hr`, federal and each state) and have someone check them.
- After a release: `prisma migrate deploy` runs with the deployment; HR migrations only add tables, columns and values.
- Photos, documents and PDFs are stored in PostgreSQL, so the database backup holds everything. Watch its size and set a
  limit for photos in HR → Settings.
