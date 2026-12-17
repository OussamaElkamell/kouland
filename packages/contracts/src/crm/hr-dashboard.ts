import { z } from "zod";
import { refSchema } from "./common";
import { BOARD_STATUSES } from "./attendance";
import { timesheetPeriodSchema, TIMESHEET_FLAGS } from "./timesheets";
import { payRunSummarySchema } from "./hr";

const amountLine = z.object({ label: z.string(), amount: z.number() });

/** A finalized pay run's totals, in the workspace's main pay currency. */
const payTotalsSchema = z.object({
  id: z.string(),
  periodStart: z.string(),
  periodEnd: z.string(),
  payDate: z.string(),
  employeeCount: z.number().int(),
  gross: z.number(),
  deductions: z.number(),
  net: z.number(),
  /** Gross divided by the number of payslips. */
  averageGross: z.number(),
});

/**
 * GET /hr/dashboard (HR view), for everyone or one department or employee. Blocks the person may not see are null:
 * `attendance` and `hours` need Attendance access, `payroll` needs Payroll access.
 */
export const hrDashboardSchema = z.object({
  headcount: z.object({
    active: z.number().int(),
    onLeave: z.number().int(),
    suspended: z.number().int(),
    /** Started this calendar month. */
    hiredThisMonth: z.number().int(),
    /** Last day this calendar month. */
    leftThisMonth: z.number().int(),
    /** Active and on-leave employees per department, largest first; null name: no department. */
    byDepartment: z.array(z.object({ name: z.string().nullable(), count: z.number().int() })),
  }),
  timeOff: z.object({
    pending: z.number().int(),
    outToday: z.number().int(),
    /** Approved time off running now or starting in the next 14 days. */
    upcoming: z.array(z.object({ id: z.string(), employee: refSchema, type: z.string(), startDate: z.string(), endDate: z.string(), days: z.number() })),
  }),
  attendance: z
    .object({
      /** How many people are in each live-board status right now. */
      counts: z.record(z.enum(BOARD_STATUSES), z.number().int()),
      /** Scheduled to work today (not on leave or a day off). */
      expected: z.number().int(),
      /** Of those, clocked in at some point today. */
      present: z.number().int(),
      missingClockOuts: z.number().int(),
      pendingCorrections: z.number().int(),
    })
    .nullable(),
  /** The chosen dates (this month so far by default); needs Attendance access. All times in minutes. */
  hours: z
    .object({
      workedMinutes: z.number().int(),
      overtimeMinutes: z.number().int(),
      /** Days of work, by what happened. */
      daysWorked: z.number().int(),
      lateDays: z.number().int(),
      absentDays: z.number().int(),
      leaveDays: z.number().int(),
      missingPunches: z.number().int(),
      /** Punches outside the allowed places. */
      outside: z.number().int(),
      overtimeBy: z.array(z.object({ employee: refSchema, minutes: z.number().int() })),
      /** The latest days with something to look at. */
      exceptions: z.array(z.object({ employee: refSchema, date: z.string(), flags: z.array(z.enum([...TIMESHEET_FLAGS, "OUTSIDE"])) })),
      exceptionCount: z.number().int(),
    })
    .nullable(),
  from: z.string(),
  to: z.string(),
  /** Recent pay periods, to choose as dates. */
  periods: z.array(timesheetPeriodSchema),
  /** To filter by. */
  employees: z.array(refSchema),
  departments: z.array(refSchema),
  payroll: z
    .object({
      /** Most payslips are in this currency; amounts in other currencies are left out of the totals. */
      currency: z.string(),
      otherCurrencies: z.boolean(),
      latest: payTotalsSchema.extend({ earnings: z.array(amountLine), deductionLines: z.array(amountLine) }).nullable(),
      previous: payTotalsSchema.nullable(),
      recent: z.array(payRunSummarySchema),
      /** The oldest pay run still in draft, and how many of its payslips have pay entered. */
      draft: z.object({ id: z.string(), periodStart: z.string(), periodEnd: z.string(), payDate: z.string(), payslips: z.number().int(), ready: z.number().int() }).nullable(),
      /** Runs waiting for approval, and approved ones waiting to be finalized. */
      toApprove: z.number().int(),
      toFinalize: z.number().int(),
      /** Per pay frequency in use, the first period without a pay run. */
      upcoming: z.array(timesheetPeriodSchema),
      /** Finalized runs by the month they were paid, the last 12 months, oldest first (YYYY-MM). */
      monthly: z.array(z.object({ month: z.string(), gross: z.number(), employerTaxes: z.number() })),
    })
    .nullable(),
});
export type HrDashboard = z.infer<typeof hrDashboardSchema>;
