# HR and payroll: administrator guide

For the people who run HR, attendance and payroll in the CRM. Employees have their own guide: `EMPLOYEE-GUIDE.md`.

## Who can do what

Settings → Accounts gives each person a level in three areas: view, view and edit, or view, edit and delete ("full").

| Area | View | Edit | Full |
|---|---|---|---|
| **HR** | Employees, time off, announcements, overview | Add and change records, schedules, notifications, privacy notice | Delete records, how long files are kept, audit log |
| **Attendance** | Everyone's attendance, photos, timesheets and reports | Decide corrections and timesheets, reopen, break and overtime rules | Delete rules and locations |
| **Payroll** | Salaries, payslips, payroll reports | Prepare pay runs, change pay, decide reimbursements | Approve and finalize pay runs, tax rules |

- Administrators can do everything.
- Managers and department heads need no area. From My HR they see the attendance, timesheets and reports of their own
  team, and decide its time off. They never see pay.
- An employee only sees their own data.

## Setting up, once

1. **HR → Settings**: company address, phone and employer tax ID (printed on paystubs), employee ID prefix.
2. **Work schedules**: hours per day, breaks, time zone and the minutes allowed before someone counts as late.
3. **Timesheets, break rules, overtime rules**: the first day of the workweek, the pay periods, and the rules that
   apply to each place. Have the rules checked by whoever advises you on labor law.
4. **Time off → Types**: vacation, sick leave and so on, with days a year.
5. **Attendance → Work locations**: the addresses where people may clock in. Clocking elsewhere is marked, not refused.
6. **Payroll → Payroll settings**: your own tax rules for places the CRM does not calculate.
7. **HR → Settings → Notifications, Privacy notice, How long files are kept**: see below.
8. **Add the employees**, each with a manager, a department, a schedule and their CRM account. The account gives them My HR.

## Every day

- **HR → Overview** shows who is working, late, absent, on a break or on leave, and what waits for a decision. Choose
  dates or a pay period (up to three months), a department or an employee: hours, overtime, exceptions and payroll
  figures follow. Headcount, today's attendance and time off follow the department and employee only.
- **Attendance → Live** is the same for each person, with photos and locations. **Corrections** lists what employees
  asked to fix. A correction never erases the original times.

## Every pay period

1. Employees send their timesheet when the period ends. Managers or HR approve it in **Attendance → Timesheets**.
2. **Payroll → New pay run** takes the approved hours, salaries, recurring items and approved reimbursements.
3. Check the payslips. **Approve**, then **Finalize**. Someone other than the preparer should do this.
4. Employees are told that their paystub (PDF) is ready. The run is now locked: fix a mistake with a **Correction run**.

The CRM does not send money or file taxes. Pay people as you do today and give your accountant the export.

## Reports

**HR → Reports** shows attendance (up to 93 days), timesheets and payroll (up to a year), by dates, department and
employee. **PDF** is for reading and printing, **CSV** for Excel or the accountant. Columns are in your CRM language.

- Attendance: one line per person and day, with times in the employee's time zone.
- Timesheets: pay periods that start between the dates. Approved ones show the approved hours.
- Payroll: payslips of finalized runs, by pay date.

Every download is recorded in the audit log.

## Notifications

HR → Settings → Notifications has a line per event, and boxes for the CRM bell, email and text message. From the
start, everything is on in the CRM; results that matter (a decision, a paystub, a missing clock-out, payroll steps)
also go by email; texts are off.

- Texts only go to employees who turned them on in My HR → My details and whose phone number is complete. They use the
  CRM's phone service (Twilio), which charges for each one.
- No notification contains an amount.
- The CRM checks every five minutes for people who are late, breaks that are due or too long, and people still clocked
  in an hour after their schedule. Each is told once.

## Privacy

- Employees read and accept the **privacy notice** before their first clock-in, and again when you change it. The
  standard text is ready in English, French and Spanish. Your own text is shown to everyone as you wrote it. Have it
  checked by whoever advises you on privacy law, above all if you work in states with rules on photos or biometrics.
- The CRM does not use face recognition. Photos are only looked at by people.
- **How long files are kept** (full HR access): attendance photos, and documents of former employees. Both are kept
  forever until you choose. Once a day, what is past the limit is **deleted for good**. Punches, timesheets, payslips,
  paystubs and the audit log always stay.
- **HR → Audit log** (full HR access) lists who changed or opened sensitive data, and when: records, bank details, pay,
  corrections, approvals, downloads, settings. Pay entries need Payroll access too. Nobody can edit it.

## When something looks wrong

| What you see | Why, and what to do |
|---|---|
| An employee cannot clock in | Their status is not Active, the camera is blocked, or they have not accepted the notice. They can ask for a correction in the meantime. |
| Hours are missing in a pay run | The timesheet was not approved. Approve it, then **Recalculate** the run. |
| A run cannot be approved | A payslip is negative or the run changed. Open the marked payslip. |
| Someone gets no texts | The box is off in Settings, they did not turn texts on, or their number has no country code. |
| "Location not shared" | The employee's browser did not give a position. It is recorded, not refused. |
