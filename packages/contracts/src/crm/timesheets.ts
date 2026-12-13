import { z } from "zod";
import { ERROR_CODES, optionalText, text } from "./common";
import { COUNTRY_CODES, EMPLOYMENT_TYPES_HR, PAY_FREQUENCIES, US_STATES, employeeSummarySchema } from "./hr";

// ---- Breaks, overtime and timesheets (HR stage 3) ----

/** MEAL: the MEAL_START/END punches. REST: the BREAK_START/END punches. */
export const BREAK_KINDS = ["MEAL", "REST"] as const;
export type BreakKind = (typeof BREAK_KINDS)[number];

export const breakPolicySchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(BREAK_KINDS),
  paid: z.boolean(),
  /** Paid: the paid length of each break. Unpaid: the shortest break allowed. */
  minutes: z.number().int(),
  maxPerDay: z.number().int().nullable(),
  minShiftMinutes: z.number().int(),
  dueAfterMinutes: z.number().int().nullable(),
  /** Empty: everyone. */
  employmentTypes: z.array(z.enum(EMPLOYMENT_TYPES_HR)),
  country: z.string().nullable(),
  region: z.string().nullable(),
  isActive: z.boolean(),
});
export type BreakPolicy = z.infer<typeof breakPolicySchema>;

const minutesField = (max: number) => z.coerce.number({ invalid_type_error: ERROR_CODES.required }).int(ERROR_CODES.invalid).min(0, ERROR_CODES.invalid).max(max, ERROR_CODES.invalid);
const optionalMinutes = (max: number) =>
  z
    .union([z.literal(""), z.null(), z.undefined(), minutesField(max)])
    .transform((v) => (v === "" || v === undefined ? null : v));
const placeFields = {
  country: z
    .string()
    .trim()
    .toUpperCase()
    .nullish()
    .transform((v) => v || null),
  region: z
    .string()
    .trim()
    .toUpperCase()
    .max(10, ERROR_CODES.tooLong)
    .nullish()
    .transform((v) => v || null),
};
function checkPlace(value: { country: string | null; region: string | null }, ctx: z.RefinementCtx) {
  if (value.country !== null && !COUNTRY_CODES.includes(value.country)) ctx.addIssue({ code: "custom", path: ["country"], message: ERROR_CODES.invalid });
  if (value.region !== null && value.country === null) ctx.addIssue({ code: "custom", path: ["country"], message: ERROR_CODES.required });
  if (value.country === "US" && value.region !== null && !(US_STATES as readonly string[]).includes(value.region)) {
    ctx.addIssue({ code: "custom", path: ["region"], message: ERROR_CODES.invalid });
  }
}

/** POST /hr/break-policies and PUT /hr/break-policies/:id (Attendance edit). */
export const breakPolicyInputSchema = z
  .object({
    name: text(80),
    kind: z.enum(BREAK_KINDS),
    paid: z.boolean(),
    minutes: minutesField(240).refine((v) => v >= 1, ERROR_CODES.invalid),
    maxPerDay: optionalMinutes(20),
    minShiftMinutes: minutesField(24 * 60).default(0),
    dueAfterMinutes: optionalMinutes(24 * 60),
    employmentTypes: z.array(z.enum(EMPLOYMENT_TYPES_HR)).default([]),
    ...placeFields,
    isActive: z.boolean().default(true),
  })
  .superRefine(checkPlace);
export type BreakPolicyInput = z.input<typeof breakPolicyInputSchema>;

/** Thresholds in minutes; null: that rule does not apply. */
export interface OvertimeValues {
  name: string;
  country: string;
  region: string | null;
  dailyMinutes: number | null;
  doubleDailyMinutes: number | null;
  weeklyMinutes: number | null;
  seventhDay: boolean;
  overtimeRate: number;
  doubleRate: number;
}

/**
 * Built-in rules, used unless the workspace adds its own rule for the same place. US federal (FLSA): over 40 hours a
 * week. California: over 8 a day or 40 a week, double time over 12 a day, and the 7th day in a row. Alaska: over 8 a
 * day or 40 a week. Nevada: the same, but daily overtime only for people paid under 1.5 times the state minimum wage.
 * Colorado: over 12 a day or 40 a week.
 */
export const BUILT_IN_OVERTIME_RULES: ReadonlyArray<OvertimeValues & { note: "NV_LOW_WAGE" | null }> = [
  { name: "United States (federal)", country: "US", region: null, dailyMinutes: null, doubleDailyMinutes: null, weeklyMinutes: 2400, seventhDay: false, overtimeRate: 1.5, doubleRate: 2, note: null },
  { name: "California", country: "US", region: "CA", dailyMinutes: 480, doubleDailyMinutes: 720, weeklyMinutes: 2400, seventhDay: true, overtimeRate: 1.5, doubleRate: 2, note: null },
  { name: "Alaska", country: "US", region: "AK", dailyMinutes: 480, doubleDailyMinutes: null, weeklyMinutes: 2400, seventhDay: false, overtimeRate: 1.5, doubleRate: 2, note: null },
  { name: "Nevada", country: "US", region: "NV", dailyMinutes: 480, doubleDailyMinutes: null, weeklyMinutes: 2400, seventhDay: false, overtimeRate: 1.5, doubleRate: 2, note: "NV_LOW_WAGE" },
  { name: "Colorado", country: "US", region: "CO", dailyMinutes: 720, doubleDailyMinutes: null, weeklyMinutes: 2400, seventhDay: false, overtimeRate: 1.5, doubleRate: 2, note: null },
];

/**
 * The rule for a place: the most specific of the workspace's own rules and the built-in ones (state before country;
 * the workspace's before the built-in one of the same place). Null: no overtime rule there.
 */
export function overtimeRuleFor<T extends OvertimeValues>(country: string, region: string | null, own: T[]): T | OvertimeValues | null {
  const at = (r: string | null) => own.find((rule) => rule.country === country && rule.region === r) ?? BUILT_IN_OVERTIME_RULES.find((rule) => rule.country === country && rule.region === r);
  return (region ? at(region) : undefined) ?? at(null) ?? null;
}

export const overtimeRuleSchema = z.object({
  /** Null for a built-in rule. */
  id: z.string().nullable(),
  name: z.string(),
  country: z.string(),
  region: z.string().nullable(),
  dailyMinutes: z.number().int().nullable(),
  doubleDailyMinutes: z.number().int().nullable(),
  weeklyMinutes: z.number().int().nullable(),
  seventhDay: z.boolean(),
  overtimeRate: z.number(),
  doubleRate: z.number(),
  builtIn: z.boolean(),
  /** A built-in rule the workspace replaced with its own. */
  replaced: z.boolean(),
  note: z.enum(["NV_LOW_WAGE"]).nullable(),
});
export type OvertimeRule = z.infer<typeof overtimeRuleSchema>;

const rate = z.coerce.number({ invalid_type_error: ERROR_CODES.required }).min(1, ERROR_CODES.invalid).max(5, ERROR_CODES.invalid);
/** POST /hr/overtime-rules and PUT /hr/overtime-rules/:id (Attendance edit). */
export const overtimeRuleInputSchema = z
  .object({
    name: text(80),
    ...placeFields,
    dailyMinutes: optionalMinutes(24 * 60),
    doubleDailyMinutes: optionalMinutes(24 * 60),
    weeklyMinutes: optionalMinutes(7 * 24 * 60),
    seventhDay: z.boolean().default(false),
    overtimeRate: rate.default(1.5),
    doubleRate: rate.default(2),
  })
  .superRefine((value, ctx) => {
    if (value.country === null) ctx.addIssue({ code: "custom", path: ["country"], message: ERROR_CODES.required });
    checkPlace(value, ctx);
    if (value.doubleDailyMinutes !== null && value.dailyMinutes !== null && value.doubleDailyMinutes <= value.dailyMinutes) {
      ctx.addIssue({ code: "custom", path: ["doubleDailyMinutes"], message: ERROR_CODES.invalid });
    }
  });
export type OvertimeRuleInput = z.input<typeof overtimeRuleInputSchema>;

// ---- Timesheets ----

export const TIMESHEET_STATUSES = ["OPEN", "SUBMITTED", "APPROVED"] as const;
export type TimesheetStatus = (typeof TIMESHEET_STATUSES)[number];

/** What a day needs looking at. */
export const TIMESHEET_FLAGS = [
  "MISSING_PUNCH",
  "IN_PROGRESS",
  "PENDING_CORRECTION",
  "ABSENT",
  "LATE",
  "EARLY_LEAVE",
  "MEAL_MISSED",
  "MEAL_SHORT",
  "BREAK_MISSED",
  "BREAK_LONG",
] as const;
export type TimesheetFlag = (typeof TIMESHEET_FLAGS)[number];

/** All times in minutes. */
export const timesheetDaySchema = z.object({
  date: z.string(),
  schedule: z.object({ start: z.string(), end: z.string() }).nullable(),
  scheduledMinutes: z.number().int(),
  firstIn: z.string().nullable(),
  lastOut: z.string().nullable(),
  /** From the first clock-in to the last clock-out. */
  elapsedMinutes: z.number().int(),
  mealMinutes: z.number().int(),
  restMinutes: z.number().int(),
  paidBreakMinutes: z.number().int(),
  unpaidBreakMinutes: z.number().int(),
  /** Elapsed minus unpaid breaks. */
  workedMinutes: z.number().int(),
  regularMinutes: z.number().int(),
  overtimeMinutes: z.number().int(),
  doubleMinutes: z.number().int(),
  lateMinutes: z.number().int(),
  earlyLeaveMinutes: z.number().int(),
  /** Approved time off that day. */
  leave: z.object({ name: z.string(), paid: z.boolean(), minutes: z.number().int() }).nullable(),
  flags: z.array(z.enum(TIMESHEET_FLAGS)),
});
export type TimesheetDay = z.infer<typeof timesheetDaySchema>;

export const timesheetTotalsSchema = z.object({
  workedMinutes: z.number().int(),
  regularMinutes: z.number().int(),
  overtimeMinutes: z.number().int(),
  doubleMinutes: z.number().int(),
  paidBreakMinutes: z.number().int(),
  unpaidBreakMinutes: z.number().int(),
  paidLeaveMinutes: z.number().int(),
  unpaidLeaveMinutes: z.number().int(),
  daysWorked: z.number().int(),
  lateDays: z.number().int(),
  absentDays: z.number().int(),
  /** Days with a flag. */
  flaggedDays: z.number().int(),
});
export type TimesheetTotals = z.infer<typeof timesheetTotalsSchema>;

/** Why it cannot be approved yet. */
export const TIMESHEET_BLOCKERS = ["NOT_OVER", "MISSING_PUNCH", "PENDING_CORRECTION", "IN_PROGRESS"] as const;

export const timesheetPeriodSchema = z.object({ start: z.string(), end: z.string(), frequency: z.enum(PAY_FREQUENCIES) });
export type TimesheetPeriod = z.infer<typeof timesheetPeriodSchema>;

const timesheetEmployeeSchema = employeeSummarySchema
  .pick({ id: true, employeeNumber: true, firstName: true, lastName: true, preferredName: true, name: true, jobTitle: true, department: true, hasPhoto: true })
  .extend({ overtimeExempt: z.boolean() });

export const timesheetSummarySchema = z.object({
  employee: timesheetEmployeeSchema,
  period: timesheetPeriodSchema,
  status: z.enum(TIMESHEET_STATUSES),
  totals: timesheetTotalsSchema,
  blockers: z.array(z.enum(TIMESHEET_BLOCKERS)),
  canApprove: z.boolean(),
});
export type TimesheetSummary = z.infer<typeof timesheetSummarySchema>;

export const timesheetSchema = timesheetSummarySchema.extend({
  timeZone: z.string(),
  /** The overtime rule used, or null: exempt or no rule for their place. */
  ruleName: z.string().nullable(),
  days: z.array(timesheetDaySchema),
  submittedAt: z.string().nullable(),
  approvedAt: z.string().nullable(),
  approvedBy: z.string().nullable(),
  reopenedAt: z.string().nullable(),
  reopenedBy: z.string().nullable(),
  reopenReason: z.string().nullable(),
  canReopen: z.boolean(),
  canSubmit: z.boolean(),
});
export type Timesheet = z.infer<typeof timesheetSchema>;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, ERROR_CODES.date);

/** GET /hr/timesheets: one pay frequency's period (the current one by default). */
export const timesheetListQuerySchema = z.object({ frequency: z.enum(PAY_FREQUENCIES).default("BIWEEKLY"), period: date.optional() });
export type TimesheetListQuery = z.input<typeof timesheetListQuerySchema>;

export const timesheetListSchema = z.object({
  period: timesheetPeriodSchema,
  /** The current period and the ones before it, newest first. */
  periods: z.array(timesheetPeriodSchema),
  /** Pay frequencies used by the people the viewer can see. */
  frequencies: z.array(z.enum(PAY_FREQUENCIES)),
  rows: z.array(timesheetSummarySchema),
});
export type TimesheetList = z.infer<typeof timesheetListSchema>;

/** GET /hr/timesheets/:employeeId and GET /hr/me/timesheet: `period` is a date inside the period (today by default). */
export const timesheetQuerySchema = z.object({ period: date.optional() });

/** POST /hr/timesheets/:employeeId/reopen (Attendance edit). */
export const timesheetReopenSchema = z.object({ period: date, reason: text(500) });
export type TimesheetReopenInput = z.input<typeof timesheetReopenSchema>;

/** POST /hr/timesheets/:employeeId/approve and POST /hr/me/timesheet/submit. */
export const timesheetActionSchema = z.object({ period: date, note: optionalText(500) });
export type TimesheetActionInput = z.input<typeof timesheetActionSchema>;

/** Minutes as "7 h 30" style hours with two decimals for payroll: 450 → 7.5. */
export const minutesToHours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
