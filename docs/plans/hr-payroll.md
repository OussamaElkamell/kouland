# HR, attendance and payroll

Requested by the client on 2026-12-09 (Eric's specification: 13 modules). Built inside the CRM, per workspace, on top
of the HR module that already exists. Built one stage at a time with a review after each.

## Decisions (2026-12-09)

- **Our own tax engine.** No payroll provider. Tax rules are data, not code: each jurisdiction has versioned rule
  sets (brackets, flat rates, wage caps, standard deductions, W-4 inputs) with an effective date, loaded from a yearly
  file and editable by a payroll administrator. Federal income tax follows IRS Publication 15-T (percentage method,
  2020+ W-4); Social Security and Medicare follow the yearly wage base and the additional Medicare rate.
- **Files stay in the database** (like employee documents and CVs today): attendance photos, profile photos and
  paystub PDFs. Photos are compressed in the browser (about 640 px JPEG, under 100 KB) before upload.
- **US and other countries.** US states get state rule sets as needed; other countries use the same generic engine
  (brackets and flat contributions) or typed-in amounts per payslip when no rule set exists.
- **Live photo only for now; face matching later**, with employee consent forms when it comes (biometric laws in
  Illinois, Texas and Washington).

## What exists today

- `Employee` with job, department, manager, employment type, status (active, on leave, terminated), pay type
  (salary or hourly), rate and frequency, address, emergency contact, documents.
- Time off: types (paid or not, days a year), allowances, requests decided by the manager or HR.
- Pay runs: HR creates a run for a period, types each payslip's earnings and deductions, finalizes. Employees see
  finalized payslips on My HR (an HTML page they can print). CSV export.
- Permissions: one `HR` area (view, edit, manage) on top of the ADMIN, MANAGER and EMPLOYEE roles.

## Stages

### Stage 1: employee records and roles (built 2026-12-10, not committed)
- Employee number (generated per workspace, e.g. `KT-0001`), profile photo, legal name, status Suspended added,
  work arrangement (office, remote, hybrid), payroll jurisdiction (country, state), work schedule.
- Restricted pay details: bank or payment details encrypted at rest (`INTEGRATIONS_KEY`), shown only to payroll.
  W-4 / tax inputs (filing status, dependents amount, other income, deductions, extra withholding).
- Employment history: every change of job, department, manager, status or pay is kept as a dated record, never
  overwritten.
- Work schedules: named weekly schedules (start and end per weekday, grace minutes), assigned per employee.
- Roles: a new `PAYROLL` area next to `HR` (pay, bank and tax details, pay runs). Payroll edit prepares; finalizing
  needs Payroll manage, so preparing and approving can be given to different people. Existing HR access was copied to
  Payroll so nothing changed for anyone. The `ATTENDANCE` area comes with stage 2, where it is first used.
- Department heads (Settings → Departments) and managers see their team on My HR; heads also decide the
  department's time off.
- Audit log (`hr_audit_logs`): pay changes, pay details changes, each look at a full bank account, status and photo
  changes. The viewer comes in stage 6.
- Not done in stage 1: a future-dated pay change applies at once (the date is recorded); stage 4 will use the dates.

### Stage 2: attendance with live photos (built 2026-12-11)
- Time clock on My HR (phone, tablet, desktop): Clock in, Go to meal, Back from meal, Clock out, and start/end of
  other break types.
- Live camera only (browser camera stream, no file picker); the event is refused without a photo. Server time, device,
  IP and GPS (when allowed) are recorded.
- Office locations with a radius (geofence); events outside an allowed place are flagged, not refused. Approved remote
  locations per employee. GPS is never required.
- Rules enforced on the server: no double clock-in, no meal without clock-in, no return without an open meal, no
  clock-out with an open break, no duplicates (same action within a minute).
- Events are append-only. Corrections are requests (forgotten clock-out, no camera, device failure) that a manager
  approves; an approved correction adds a correcting event that points to the original, with an audit record.
- Live board for managers: working, on meal, on break, not clocked in, late, missing clock-out, exceptions.
- New access area **Attendance** (view, edit, manage); the migration gave it to everyone who had HR, at the same level.
- A shift left open for 16 hours counts as a missing clock-out, so the next clock-in is accepted.
- Nobody corrects their own attendance, except administrators.
- Left to later stages: worked hours and break rules (3); notifications, the privacy notice before the first clock-in,
  photo retention and the audit viewer (6).

### Stage 3: breaks and timesheets (built 2026-12-12)
- **Break rules** (HR → Settings): meal or rest, paid or unpaid, length, how many a day, from what shift length and
  within how many hours they are owed, by country/state and employment type. The most specific active rule applies
  (state, then country, then employment type). Without a rule, meals are unpaid and rest breaks paid. A paid break
  longer than its length, an unpaid meal that is too short, or an owed break not taken in time flags the day. The live
  board shows "Meal break due" / "Long break" while someone is working.
- **Daily calculation:** elapsed time, paid and unpaid breaks, worked hours, late arrival, early departure, absence,
  approved leave (paid or unpaid, counted at the scheduled hours of the day), missing clock-out, waiting corrections.
- **Overtime rules are data.** Built-in: US federal (over 40 h a week), California (8 h / 12 h a day, 40 h a week,
  7th day in a row), Alaska, Nevada (with a note: daily overtime only below 1.5 × minimum wage) and Colorado (12 h a
  day). Any other country or state is added as the workspace's own rule, and a built-in one can be customized (the
  own rule replaces it). The state rule applies first, then the country rule. Rates 1.5 and 2 by default.
- **Overtime exempt** flag on each employee (set for salaried staff by the migration and by default). Exempt staff get
  no overtime. Salaried non-exempt staff get overtime at their hourly equivalent (salary / 2080).
- **Timesheets follow each employee's pay frequency** (weekly and every two weeks count from an anchor date in HR
  Settings; twice a month is 1–15 / 16–end). Weekly overtime counts from the workweek start (Sunday by default).
- **Approval:** the employee sends theirs from My HR once the period is over; the manager or department head approves
  (Attendance → Timesheets); HR with Attendance edit can approve anyone and reopen with a reason. Approval is refused
  while a clock-out is missing, a correction waits or a shift is still running. An approved timesheet is a frozen
  snapshot and locks corrections for its days. Reopening is refused once a finalized pay run covers the period.
- **Payroll:** a new pay run fills hours from approved timesheets only: regular hours, paid time off, overtime and
  double time as their own lines at the rule's rates. The run page warns about employees whose timesheet is not
  approved yet.
- Left to later stages: tax engine and pay stubs (4); notifications for breaks and approvals (6).

### Stage 4: payroll engine (built 2026-12-14)
- Earning types (regular, overtime, bonus, commission, incentive, allowance, holiday, paid leave, reimbursement,
  other) and deduction types (health insurance, retirement pre- or after-tax, advance repayment, garnishment, other).
  Each workspace gets the default types on first use and can add its own (HR → Payroll → Payroll settings). A type's
  category decides its tax treatment: earnings are taxable or not; deductions are after tax, before income tax
  (401(k)) or before income tax and FICA (section 125 health plan).
- Recurring per-employee items on the employee page: a fixed amount or a percentage of taxable gross, optional dates
  and a total limit (advances stop once finalized runs reach it).
- Tax engine (`apps/api/src/hr/payroll-tax.ts`, pure and unit-tested), calculated per payslip on the annualized
  wages:
  - Federal income tax: IRS Publication 15-T 2026 and 2027, annual percentage method for W-4 2020 or later
    (Worksheet 1A). Correction runs use the 22 % supplemental rate.
  - Social Security 6.2 % up to the wage base ($184,500 in 2026, $192,300 in 2027), Medicare 1.45 %, additional
    Medicare 0.9 % over $200,000, and the employer shares; FUTA 0.6 % on the first $7,000.
  - California (EDD Method B, 2026 and 2027): income tax with the state filing status and allowances (DE 4), SDI
    (1.3 % in 2026, 1.4 % in 2027, no wage limit) and employer ETT 0.1 % on $7,000. Checked against the EDD worked
    examples. Correction runs use the 6.6 % supplemental rate.
  - Own rules per workspace for other states and countries: income tax (annual brackets, standard deduction, credit
    per allowance) or employee or employer contributions (rate, annual wage limit, for example SUTA). An own
    California income tax rule replaces the built-in one. US federal rules cannot be replaced.
  - Wage limits use the year-to-date wages of finalized runs paid in the same year. A year without official tables
    uses the latest earlier ones and the payslip says so.
- Workflow: create (imports approved hours, salaries and recurring items), recalculate (keeps lines changed by hand
  and taxes fixed by hand), adjust payslips (types, amounts, tax overrides), approve, finalize. Payroll edit prepares;
  a different person with Payroll manage approves and finalizes (administrators can do both). An approved run can be
  sent back to draft with a reason. Finalized runs are locked.
- Corrections: a correction run linked to a finalized run, for chosen employees, holding only the differences
  (negative amounts allowed), paid on its own date. The original stays locked; year to date includes both.
- Year-to-date totals per employee, per earning, tax and deduction, on the payslip, the employee page and My HR.
- Sources: IRS Pub. 15-T (2026, 2027), SSA wage base announcements, EDD Method B tables (2026, 2027). The figures
  live in `packages/contracts/src/crm/payroll.ts` and must be updated each year.

### Stage 5: PDF paystubs and the employee portal (built 2026-12-17)
- **PDF paystubs** (`apps/api/src/hr/paystub-pdf.ts`, pdfkit): made when a run is finalized, in US Letter and A4, and
  kept in the database. Logo, company details, number, employee and period, earnings, taxes, deductions, employer
  contributions, gross, net and year to date. Runs finalized before this stage get theirs when first opened.
- Number `PS-000001`, counted per workspace. A correction keeps the number and takes the next version, so version 1
  and later ones stay as they were issued. A stored PDF is never made again or changed.
- Language: the employee's CRM language (en, fr, es), English otherwise. The embedded fonts cover Latin, Greek,
  Cyrillic and Vietnamese, not Arabic or Chinese.
- Company address, phone and employer tax ID: HR → Settings. Changing them does not change paystubs already made.
- **My HR** in four views: overview (clock, announcements, time off), time (timesheets, own attendance with photos,
  corrections), pay (payslips and PDFs, reimbursements, year to date, salary history) and my details.
- **Reimbursements:** employees ask on My HR, with an optional receipt. Payroll edit decides, never on one's own
  request (administrators excepted). An approved one is added to the next regular run without taxes and is paid once.
- **Announcements:** HR edit publishes for everyone or one department, pinned or until a date. Employees with a CRM
  account get a notification.

### Stage 6: dashboard, reports and notifications (built 2026-12-17)
- **Overview** with every figure in Eric's list, filtered by employee, department, dates and pay period (93 days at most).
- **Reports** (`hr-reports.service.ts`): attendance, timesheets and payroll, on screen, as CSV and as PDF, in the
  reader's language. Managers and department heads get their team's, never payroll. Downloads are audited.
- **Notifications**: 16 events, each by CRM bell, email and text as chosen in HR settings. Email is on for results that
  matter; texts are off, and need the employee's own agreement. Amounts are never sent. `hr_alerts_sent` keeps the timed
  ones (late, breaks, still clocked in, missing clock-out) to one each.
- **Privacy notice** accepted before the first clock-in, and again when the text changes. Standard text in en, fr and es.
- **Retention** for attendance photos and former employees' documents: off until HR with full access chooses.
- **Audit log** for HR with full access; pay entries need Payroll access too.
- Guides in `docs/hr/`: administrators, employees, API and tests.

## Limits to tell the client

- A tax engine of our own must be updated every year (federal and each state used), and someone at Kouland must check
  the new figures. Payroll providers carry that responsibility; we will not.
- This does not file taxes or produce W-2s, 941s or state returns, and does not send money to employees. Those stay
  with the accountant unless added later.
- Browser photos can be faked by a determined person (a photo of a photo); face matching and liveness come later.
