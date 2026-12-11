import { z } from "zod";
import { refSchema } from "./common";
import { BOARD_STATUSES } from "./attendance";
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
 * GET /hr/dashboard (HR view). Blocks the person may not see are null: `attendance` needs Attendance access,
 * `payroll` needs Payroll access.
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
    })
    .nullable(),
});
export type HrDashboard = z.infer<typeof hrDashboardSchema>;
