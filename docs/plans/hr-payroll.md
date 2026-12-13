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

### Stage 4: payroll engine
- Earning types (regular, overtime, bonus, commission, incentive, allowance, holiday, paid leave, reimbursement,
  other) and deduction types (taxes, health insurance, retirement pre- or post-tax, advance repayment, garnishment,
  other), with recurring per-employee amounts.
- Tax engine and rule sets (see Decisions), employer contributions shown apart (employer Social Security, Medicare,
  FUTA/SUTA where set).
- Workflow: create period, import approved hours and salaries, calculate, review and adjust, approve (by someone with
  the approve right), finalize. Finalized payroll is locked; corrections are adjustment records or a correction run.
- Year-to-date totals per employee, per earning and deduction.

### Stage 5: PDF paystubs and the employee portal
- PDF paystub generated on finalize (Kouland Technology logo, company details, document number, employee and period,
  earnings, deductions, employer contributions, gross and net, year-to-date), A4 and US Letter, stored in the
  database. A correction creates a new version; old versions stay.
- My HR: paystubs (view, download, print), payroll history, year-to-date, salary history, timesheets, own attendance
  photos, time off, reimbursement requests, announcements, editing allowed personal fields.

### Stage 6: dashboard, reports and notifications
- HR dashboard with the figures in Eric's list, filters by employee, department, date and period.
- Reports in PDF and CSV: attendance, timesheets, payroll.
- Notifications in the CRM, by email and optionally SMS: clock events, missed clock-out, late arrival, location flag,
  pending corrections, leave and timesheet decisions, payroll approval, new paystub.
- Retention settings for photos and documents, privacy notice shown before the first clock-in, audit log viewer.
- Documentation: administrator guide, employee guide, API and testing notes.

## Limits to tell the client

- A tax engine of our own must be updated every year (federal and each state used), and someone at Kouland must check
  the new figures. Payroll providers carry that responsibility; we will not.
- This does not file taxes or produce W-2s, 941s or state returns, and does not send money to employees. Those stay
  with the accountant unless added later.
- Browser photos can be faked by a determined person (a photo of a photo); face matching and liveness come later.
