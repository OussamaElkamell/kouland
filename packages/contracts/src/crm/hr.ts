import { z } from "zod";
import { hrAlertSettingsSchema } from "./hr-alerts";
import { payslipLineSchema, ytdSchema } from "./payroll-lines";
import { amount, ERROR_CODES, idSchema, optionalAmount, optionalDate, optionalEmail, optionalPhone, optionalText, pageQuery, refSchema, text } from "./common";

// ---- HR: Kouland's own employees (US): records, time off and payroll records ----

export const EMPLOYMENT_TYPES_HR = ["FULL_TIME", "PART_TIME", "TEMPORARY", "CONTRACTOR", "INTERN"] as const;
export const EMPLOYEE_STATUSES = ["ACTIVE", "ON_LEAVE", "SUSPENDED", "TERMINATED"] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];
export const WORK_ARRANGEMENTS = ["OFFICE", "REMOTE", "HYBRID"] as const;
export const PAYMENT_METHODS_HR = ["DIRECT_DEPOSIT", "CHECK", "CASH", "OTHER"] as const;
export const FILING_STATUSES = ["SINGLE", "MARRIED_JOINTLY", "HEAD_OF_HOUSEHOLD"] as const;
export const BANK_ACCOUNT_TYPES = ["CHECKING", "SAVINGS"] as const;
export const EMPLOYMENT_EVENT_KINDS = ["HIRED", "JOB", "PAY", "STATUS"] as const;
/** US states, DC and territories, for the payroll tax state. */
export const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME",
  "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI",
  "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY", "PR", "GU", "VI", "AS", "MP",
] as const;
/** ISO 3166-1 alpha-2 country codes; names come from the browser (Intl.DisplayNames). */
export const COUNTRY_CODES = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC " +
  "CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD " +
  "GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH " +
  "KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW " +
  "MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC " +
  "SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY " +
  "UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
).split(" ");
export const PAY_TYPES = ["SALARY", "HOURLY"] as const;
export const PAY_FREQUENCIES = ["WEEKLY", "BIWEEKLY", "SEMIMONTHLY", "MONTHLY"] as const;
export type PayFrequency = (typeof PAY_FREQUENCIES)[number];
/** Pay periods in a year for each frequency (US). */
export const PERIODS_PER_YEAR: Record<PayFrequency, number> = { WEEKLY: 52, BIWEEKLY: 26, SEMIMONTHLY: 24, MONTHLY: 12 };
export const DOCUMENT_CATEGORIES = ["CONTRACT", "IDENTITY", "TAX_FORM", "CERTIFICATE", "OTHER"] as const;
export const LEAVE_STATUSES = ["PENDING", "APPROVED", "REFUSED", "CANCELLED"] as const;
export const PAY_RUN_STATUSES = ["DRAFT", "APPROVED", "FINALIZED"] as const;

export const requiredDate = z
  .string({ required_error: ERROR_CODES.required })
  .trim()
  .min(1, ERROR_CODES.required)
  .refine((value) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)), ERROR_CODES.date);

/** Days between two calendar dates (both included) that fall on Monday to Friday. */
export function weekdaysBetween(start: string, end: string): number {
  const from = Date.parse(`${start}T00:00:00Z`);
  const to = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(from) || Number.isNaN(to) || to < from) return 0;
  let days = 0;
  for (let t = from; t <= to; t += 86_400_000) {
    const day = new Date(t).getUTCDay();
    if (day !== 0 && day !== 6) days++;
  }
  return days;
}

// ---- Employees ----

export const employeeSummarySchema = z.object({
  id: z.string(),
  /** e.g. EMP-0001, given when the record is created and never changed. */
  employeeNumber: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  /** The name they go by, when it differs from the legal first name. */
  preferredName: z.string().nullable(),
  name: z.string(),
  jobTitle: z.string(),
  workArrangement: z.enum(WORK_ARRANGEMENTS),
  hasPhoto: z.boolean(),
  workEmail: z.string().nullable(),
  department: refSchema.nullable(),
  manager: refSchema.nullable(),
  employmentType: z.enum(EMPLOYMENT_TYPES_HR),
  status: z.enum(EMPLOYEE_STATUSES),
  startDate: z.string(),
  /** Their CRM account, when they have one. */
  user: refSchema.nullable(),
});
export type EmployeeSummary = z.infer<typeof employeeSummarySchema>;

export const employeeDocumentSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.enum(DOCUMENT_CATEGORIES),
  fileName: z.string(),
  mimeType: z.string(),
  size: z.number().int(),
  uploadedBy: refSchema.nullable(),
  createdAt: z.string(),
});
export type EmployeeDocument = z.infer<typeof employeeDocumentSchema>;

/** What the employee and HR both see. */
export const employeeProfileSchema = employeeSummarySchema.extend({
  middleName: z.string().nullable(),
  personalEmail: z.string().nullable(),
  phone: z.string().nullable(),
  endDate: z.string().nullable(),
  dateOfBirth: z.string().nullable(),
  schedule: refSchema.nullable(),
  /** Payroll tax jurisdiction: ISO country code and, in the US, the state code. */
  taxCountry: z.string(),
  taxRegion: z.string().nullable(),
  /** Pay is null for people without Payroll access (the employee always sees their own). */
  payType: z.enum(PAY_TYPES).nullable(),
  payRate: z.number().nullable(),
  payFrequency: z.enum(PAY_FREQUENCIES).nullable(),
  /** Not paid overtime. */
  overtimeExempt: z.boolean(),
  currency: z.string(),
  addressLine: z.string().nullable(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.string().nullable(),
  emergencyName: z.string().nullable(),
  emergencyPhone: z.string().nullable(),
  emergencyRelation: z.string().nullable(),
  reports: z.array(refSchema),
});
export type EmployeeProfile = z.infer<typeof employeeProfileSchema>;

/** GET /hr/employees/:id (HR): the profile, HR's notes and the documents. */
export const employeeDetailSchema = employeeProfileSchema.extend({
  notes: z.string().nullable(),
  documents: z.array(employeeDocumentSchema),
});
export type EmployeeDetail = z.infer<typeof employeeDetailSchema>;

export const EMPLOYEE_VIEWS = ["current", "ACTIVE", "ON_LEAVE", "SUSPENDED", "TERMINATED", "all"] as const;
export const employeeListQuerySchema = z.object({
  ...pageQuery,
  view: z.enum(EMPLOYEE_VIEWS).default("current"),
  departmentId: idSchema.optional(),
});
export type EmployeeListQuery = z.input<typeof employeeListQuerySchema>;

/** Fields the employee may change themselves (My HR). */
const selfFields = {
  personalEmail: optionalEmail,
  phone: optionalPhone,
  addressLine: optionalText(200),
  city: optionalText(120),
  state: optionalText(80),
  postalCode: optionalText(20),
  country: optionalText(120),
  emergencyName: optionalText(120),
  emergencyPhone: optionalPhone,
  emergencyRelation: optionalText(60),
};

const nullableId = idSchema.nullish().transform((v) => v ?? null);

/** Country code (upper case), and the state when the country is the US. */
function checkJurisdiction(value: { taxCountry: string; taxRegion: string | null }, ctx: z.RefinementCtx) {
  if (!COUNTRY_CODES.includes(value.taxCountry)) ctx.addIssue({ code: "custom", path: ["taxCountry"], message: ERROR_CODES.invalid });
  if (value.taxCountry === "US" && value.taxRegion !== null && !(US_STATES as readonly string[]).includes(value.taxRegion)) {
    ctx.addIssue({ code: "custom", path: ["taxRegion"], message: ERROR_CODES.invalid });
  }
}

/**
 * POST /hr/employees and PUT /hr/employees/:id (HR). New records start Active; the status changes through
 * POST /hr/employees/:id/status. Pay is only read on creation and only from someone with Payroll edit access; later
 * changes go through POST /hr/employees/:id/pay so they are dated and kept.
 */
export const employeeInputSchema = z
  .object({
    firstName: text(80),
    middleName: optionalText(80),
    lastName: text(80),
    preferredName: optionalText(80),
    workEmail: optionalEmail,
    jobTitle: text(120),
    departmentId: nullableId,
    managerId: nullableId,
    userId: nullableId,
    scheduleId: nullableId,
    employmentType: z.enum(EMPLOYMENT_TYPES_HR).default("FULL_TIME"),
    workArrangement: z.enum(WORK_ARRANGEMENTS).default("OFFICE"),
    startDate: requiredDate,
    dateOfBirth: optionalDate,
    taxCountry: z.string().trim().toUpperCase().default("US"),
    taxRegion: z
      .string()
      .trim()
      .toUpperCase()
      .max(10, ERROR_CODES.tooLong)
      .nullish()
      .transform((v) => v || null),
    payType: z.enum(PAY_TYPES).default("SALARY"),
    payRate: optionalAmount,
    payFrequency: z.enum(PAY_FREQUENCIES).default("BIWEEKLY"),
    /** Left out: unchanged, or on creation exempt when salaried. */
    overtimeExempt: z.boolean().optional(),
    notes: optionalText(5000),
    ...selfFields,
  })
  .superRefine(checkJurisdiction);
export type EmployeeInput = z.input<typeof employeeInputSchema>;

/** POST /hr/employees/:id/status: activate, put on leave, suspend or terminate. A reason is required except to activate. */
export const statusChangeSchema = z
  .object({ status: z.enum(EMPLOYEE_STATUSES), effectiveDate: requiredDate, reason: optionalText(1000) })
  .refine((value) => value.status === "ACTIVE" || value.reason !== null, { path: ["reason"], message: ERROR_CODES.required });
export type StatusChangeInput = z.input<typeof statusChangeSchema>;

/** POST /hr/employees/:id/pay (Payroll edit): a raise, a change to hourly… kept in the history. */
export const payChangeSchema = z.object({
  payType: z.enum(PAY_TYPES),
  payRate: amount,
  payFrequency: z.enum(PAY_FREQUENCIES),
  effectiveDate: requiredDate,
  reason: optionalText(1000),
});
export type PayChangeInput = z.input<typeof payChangeSchema>;

export const employmentChangeSchema = z.object({ field: z.string(), from: z.string().nullable(), to: z.string().nullable() });
export type EmploymentChange = z.infer<typeof employmentChangeSchema>;

/** GET /hr/employees/:id/history: newest first. Pay changes only appear with Payroll access. */
export const employmentEventSchema = z.object({
  id: z.string(),
  kind: z.enum(EMPLOYMENT_EVENT_KINDS),
  effectiveDate: z.string(),
  changes: z.array(employmentChangeSchema),
  reason: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
});
export type EmploymentEvent = z.infer<typeof employmentEventSchema>;

// ---- Pay details (Payroll access) ----

/** GET /hr/employees/:id/pay-details. The bank account is never sent back in full here. */
export const payDetailsSchema = z.object({
  paymentMethod: z.enum(PAYMENT_METHODS_HR),
  bankName: z.string().nullable(),
  bankAccountType: z.enum(BANK_ACCOUNT_TYPES).nullable(),
  /** Last four digits of the account, or null when no account is saved. */
  bankLast4: z.string().nullable(),
  filingStatus: z.enum(FILING_STATUSES),
  multipleJobs: z.boolean(),
  dependentsAmount: z.number(),
  otherIncome: z.number(),
  deductionsAmount: z.number(),
  extraWithholding: z.number(),
  exempt: z.boolean(),
  regionAllowances: z.number().int(),
  regionExtra: z.number(),
  /** State filing status when it differs from the federal one (California DE 4); null: the same. */
  regionFilingStatus: z.enum(FILING_STATUSES).nullable(),
  /** California DE 4: additional allowances for estimated deductions. */
  regionDeductionAllowances: z.number().int(),
  updatedAt: z.string().nullable(),
});
export type PayDetails = z.infer<typeof payDetailsSchema>;

const digits = (min: number, max: number) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s-]/g, "").toUpperCase())
    .refine((v) => new RegExp(`^[A-Z0-9]{${min},${max}}$`).test(v), ERROR_CODES.invalid);

/** The bank account in full (POST /hr/employees/:id/pay-details/bank, Payroll edit; each look is recorded). */
export const bankAccountSchema = z.object({
  accountHolder: text(120),
  /** US routing number (9 digits), or the bank code / SWIFT abroad. */
  routingNumber: digits(4, 34),
  /** Account number, or IBAN abroad. */
  accountNumber: digits(4, 34),
});
export type BankAccount = z.output<typeof bankAccountSchema>;

/** PUT /hr/employees/:id/pay-details (Payroll edit). `bank`: left out keeps the saved account; null removes it. */
export const payDetailsInputSchema = z.object({
  paymentMethod: z.enum(PAYMENT_METHODS_HR).default("DIRECT_DEPOSIT"),
  bankName: optionalText(120),
  bankAccountType: z
    .enum(BANK_ACCOUNT_TYPES)
    .nullish()
    .transform((v) => v ?? null),
  bank: bankAccountSchema.nullable().optional(),
  filingStatus: z.enum(FILING_STATUSES).default("SINGLE"),
  multipleJobs: z.boolean().default(false),
  dependentsAmount: amount.default(0),
  otherIncome: amount.default(0),
  deductionsAmount: amount.default(0),
  extraWithholding: amount.default(0),
  exempt: z.boolean().default(false),
  regionAllowances: z.coerce.number().int().min(0, ERROR_CODES.invalid).max(99, ERROR_CODES.invalid).default(0),
  regionExtra: amount.default(0),
  regionFilingStatus: z
    .enum(FILING_STATUSES)
    .nullish()
    .transform((v) => v ?? null),
  regionDeductionAllowances: z.coerce.number().int().min(0, ERROR_CODES.invalid).max(99, ERROR_CODES.invalid).default(0),
});
export type PayDetailsInput = z.input<typeof payDetailsInputSchema>;

// ---- Work schedules and HR settings ----

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export const scheduleDaySchema = z
  .object({
    /** 1 = Monday … 7 = Sunday. */
    day: z.coerce.number().int().min(1).max(7),
    start: z.string().regex(TIME, ERROR_CODES.invalid),
    end: z.string().regex(TIME, ERROR_CODES.invalid),
  })
  .refine((value) => value.end !== value.start, { path: ["end"], message: ERROR_CODES.invalid });
export type ScheduleDay = z.infer<typeof scheduleDaySchema>;

/** Minutes worked in a schedule day; an end before the start runs past midnight. */
export function scheduleDayMinutes(day: Pick<ScheduleDay, "start" | "end">): number {
  const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const minutes = toMinutes(day.end) - toMinutes(day.start);
  return minutes > 0 ? minutes : minutes + 24 * 60;
}

export const workScheduleSchema = z.object({
  id: z.string(),
  name: z.string(),
  timeZone: z.string().nullable(),
  days: z.array(scheduleDaySchema),
  graceMinutes: z.number().int(),
  isActive: z.boolean(),
  employeeCount: z.number().int(),
});
export type WorkSchedule = z.infer<typeof workScheduleSchema>;

export const workScheduleInputSchema = z.object({
  name: text(80),
  timeZone: optionalText(60),
  days: z
    .array(scheduleDaySchema)
    .max(7)
    .refine((days) => new Set(days.map((d) => d.day)).size === days.length, ERROR_CODES.invalid),
  graceMinutes: z.coerce.number().int().min(0, ERROR_CODES.invalid).max(240, ERROR_CODES.invalid).default(5),
  isActive: z.boolean().default(true),
});
export type WorkScheduleInput = z.input<typeof workScheduleInputSchema>;

/** GET/PUT /hr/settings. The prefix only applies to new employees; existing numbers never change. */
export const hrSettingsSchema = z.object({
  employeeNumberPrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{0,10}$/, ERROR_CODES.invalid)
    .default("EMP-"),
  /** First day of the workweek for weekly overtime (Monday = 1 … Sunday = 7). */
  workweekStart: z.coerce.number().int().min(1, ERROR_CODES.invalid).max(7, ERROR_CODES.invalid).default(7),
  /** The first day of any weekly or every-two-weeks pay period; the others follow from it. */
  periodAnchor: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, ERROR_CODES.date).default("2026-01-04"),
  /** Printed on paystubs under the company's legal name. */
  companyAddress: z.string().trim().max(300, ERROR_CODES.tooLong).default(""),
  companyPhone: z.string().trim().max(40, ERROR_CODES.tooLong).default(""),
  /** The employer's tax number (EIN in the US). */
  companyTaxId: z.string().trim().max(40, ERROR_CODES.tooLong).default(""),
  /** How each HR notification is sent. */
  alerts: hrAlertSettingsSchema.default({}),
  /** Attendance photos older than this many days are deleted for good; 0 keeps them. */
  photoRetentionDays: z.coerce.number().int().refine((v) => v === 0 || (v >= 30 && v <= 3650), ERROR_CODES.invalid).default(0),
  /** Documents of employees who left this many years ago are deleted for good; 0 keeps them. Paystubs always stay. */
  documentRetentionYears: z.coerce.number().int().min(0, ERROR_CODES.invalid).max(50, ERROR_CODES.invalid).default(0),
  /** Shown before the first clock-in. Empty: the CRM's own text. */
  privacyNotice: z.string().trim().max(10_000, ERROR_CODES.tooLong).default(""),
  /** Set by the server: goes up when the notice changes, and everyone accepts it again. */
  privacyNoticeVersion: z.coerce.number().int().min(1).default(1),
});
export type HrSettings = z.output<typeof hrSettingsSchema>;
export type HrSettingsInput = z.input<typeof hrSettingsSchema>;

export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

/** PATCH /hr/me (the employee). */
export const selfUpdateSchema = z.object(selfFields);
export type SelfUpdateInput = z.input<typeof selfUpdateSchema>;

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
/** Accepted document types and their extensions. */
export const DOCUMENT_TYPES = {
  "application/pdf": ".pdf",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
} as const;
export const DOCUMENT_ACCEPT = Object.entries(DOCUMENT_TYPES)
  .flatMap(([type, extension]) => [type, extension])
  .join(",");
export const documentInputSchema = z.object({ name: text(120), category: z.enum(DOCUMENT_CATEGORIES).default("OTHER") });
export type DocumentInput = z.input<typeof documentInputSchema>;

// ---- Time off ----

export const leaveTypeSchema = z.object({ id: z.string(), name: z.string(), paid: z.boolean(), daysPerYear: z.number(), isActive: z.boolean() });
export type LeaveType = z.infer<typeof leaveTypeSchema>;

export const leaveTypeInputSchema = z.object({
  name: text(60),
  paid: z.boolean().default(true),
  daysPerYear: z.coerce.number().min(0, ERROR_CODES.invalid).max(365, ERROR_CODES.invalid).default(0),
  isActive: z.boolean().default(true),
});
export type LeaveTypeInput = z.input<typeof leaveTypeInputSchema>;

export const leaveRequestSchema = z.object({
  id: z.string(),
  employee: refSchema,
  leaveType: refSchema,
  startDate: z.string(),
  endDate: z.string(),
  days: z.number(),
  reason: z.string().nullable(),
  status: z.enum(LEAVE_STATUSES),
  decidedBy: refSchema.nullable(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string().nullable(),
  createdAt: z.string(),
});
export type LeaveRequest = z.infer<typeof leaveRequestSchema>;

/** POST /hr/me/leave (the employee) or POST /hr/leave (HR, with employeeId). */
export const leaveRequestInputSchema = z
  .object({
    employeeId: idSchema.optional(),
    leaveTypeId: idSchema,
    startDate: requiredDate,
    endDate: requiredDate,
    reason: optionalText(1000),
  })
  .refine((value) => value.endDate >= value.startDate, { path: ["endDate"], message: ERROR_CODES.date })
  .refine((value) => weekdaysBetween(value.startDate, value.endDate) > 0, { path: ["endDate"], message: "noWeekdays" });
export type LeaveRequestInput = z.input<typeof leaveRequestInputSchema>;

/** POST /hr/leave/:id/decision (the manager or HR). */
export const leaveDecisionSchema = z.object({ status: z.enum(["APPROVED", "REFUSED"]), note: optionalText(1000) });
export type LeaveDecisionInput = z.input<typeof leaveDecisionSchema>;

export const LEAVE_VIEWS = ["pending", "upcoming", "all"] as const;
export const leaveListQuerySchema = z.object({
  ...pageQuery,
  view: z.enum(LEAVE_VIEWS).default("pending"),
  employeeId: idSchema.optional(),
});
export type LeaveListQuery = z.input<typeof leaveListQuerySchema>;

export const leaveBalanceSchema = z.object({
  leaveType: leaveTypeSchema,
  year: z.number().int(),
  /** Days allowed this year; null when the type has no limit. */
  allowed: z.number().nullable(),
  used: z.number(),
  pending: z.number(),
  remaining: z.number().nullable(),
});
export type LeaveBalance = z.infer<typeof leaveBalanceSchema>;

/** PUT /hr/employees/:id/allowances: an employee's own days for a type and year. */
export const allowanceInputSchema = z.object({
  leaveTypeId: idSchema,
  year: z.coerce.number().int().min(2000).max(2100),
  days: z.coerce.number().min(0, ERROR_CODES.invalid).max(365, ERROR_CODES.invalid),
});
export type AllowanceInput = z.input<typeof allowanceInputSchema>;

// ---- Payroll records ----

export const payRunRefSchema = z.object({ id: z.string(), periodStart: z.string(), periodEnd: z.string(), payDate: z.string(), status: z.enum(PAY_RUN_STATUSES), kind: z.enum(["REGULAR", "CORRECTION"]) });

export const payslipSchema = z.object({
  id: z.string(),
  payRun: payRunRefSchema,
  employee: refSchema,
  jobTitle: z.string(),
  payType: z.enum(PAY_TYPES),
  payRate: z.number(),
  payFrequency: z.enum(PAY_FREQUENCIES),
  hours: z.number().nullable(),
  /** Hours from the approved timesheets of the period (people paid by the hour or paid overtime); null otherwise. */
  timesheet: z
    .object({ approved: z.number().int(), expected: z.number().int(), regularHours: z.number(), leaveHours: z.number(), overtimeHours: z.number(), doubleHours: z.number() })
    .nullable(),
  lines: z.array(payslipLineSchema),
  gross: z.number(),
  /** Employee taxes withheld. */
  taxes: z.number(),
  /** Other deductions (benefits, retirement, repayments…). */
  deductions: z.number(),
  net: z.number(),
  /** Paid by the company on top of the gross; not in the net. */
  employerTaxes: z.number(),
  currency: z.string(),
  /** Tax tables used: the pay date's year, or an earlier year when that year's figures are not in the CRM yet. */
  taxYear: z.number().int().nullable(),
  taxTablesOutdated: z.boolean(),
  /** The PDF's number and version, once the run is finalized. */
  document: z.object({ number: z.string(), version: z.number().int() }).nullable(),
  /** Year to date including this payslip (finalized runs only, plus this one). Null in lists. */
  ytd: ytdSchema.nullable(),
});
export type Payslip = z.infer<typeof payslipSchema>;

/** GET /hr/payslips/:id: the payslip with the company it is from. */
export const payslipDetailSchema = payslipSchema.extend({
  company: z.object({ name: z.string(), address: z.string(), phone: z.string(), taxId: z.string(), showLogo: z.boolean() }),
});
export type PayslipDetail = z.infer<typeof payslipDetailSchema>;

export const payRunSummarySchema = z.object({
  id: z.string(),
  periodStart: z.string(),
  periodEnd: z.string(),
  payDate: z.string(),
  payFrequency: z.enum(PAY_FREQUENCIES),
  status: z.enum(PAY_RUN_STATUSES),
  kind: z.enum(["REGULAR", "CORRECTION"]),
  /** Correction runs: the run they correct. */
  corrects: z.object({ id: z.string(), periodStart: z.string(), periodEnd: z.string(), payDate: z.string() }).nullable(),
  employeeCount: z.number().int(),
  totalGross: z.number(),
  totalNet: z.number(),
  createdAt: z.string(),
});
export type PayRunSummary = z.infer<typeof payRunSummarySchema>;

export const payRunDetailSchema = payRunSummarySchema.extend({
  notes: z.string().nullable(),
  totalTaxes: z.number(),
  totalDeductions: z.number(),
  totalEmployerTaxes: z.number(),
  preparedBy: z.string().nullable(),
  approvedAt: z.string().nullable(),
  approvedBy: z.string().nullable(),
  returnedReason: z.string().nullable(),
  finalizedAt: z.string().nullable(),
  /** Correction runs made from this one. */
  corrections: z.array(z.object({ id: z.string(), payDate: z.string(), status: z.enum(PAY_RUN_STATUSES) })),
  /** What the signed-in person may do now. */
  canEdit: z.boolean(),
  canApprove: z.boolean(),
  /** Why approving is refused (the same person prepared it). */
  approveBlocked: z.enum(["SAME_PERSON"]).nullable(),
  canFinalize: z.boolean(),
  payslips: z.array(payslipSchema),
});
export type PayRunDetail = z.infer<typeof payRunDetailSchema>;

/** POST /hr/pay-runs: payslips are created for every active employee paid at that frequency. */
export const payRunInputSchema = z
  .object({
    periodStart: requiredDate,
    periodEnd: requiredDate,
    payDate: requiredDate,
    payFrequency: z.enum(PAY_FREQUENCIES),
    notes: optionalText(2000),
  })
  .refine((value) => value.periodEnd >= value.periodStart, { path: ["periodEnd"], message: ERROR_CODES.date });
export type PayRunInput = z.input<typeof payRunInputSchema>;

// ---- My HR (self-service) ----

/** GET /hr/me */
export const myHrSchema = z.object({
  /** Null when the signed-in account is not linked to an employee record. */
  employee: employeeProfileSchema.nullable(),
  balances: z.array(leaveBalanceSchema),
  requests: z.array(leaveRequestSchema),
  /** Payslips of finalized pay runs, newest first. */
  payslips: z.array(payslipSchema),
  /** Requests waiting for the person as a manager. */
  teamRequests: z.array(leaveRequestSchema),
  /** People the person manages (directly or through others) and, for a department head, the department. */
  team: z.array(employeeSummarySchema).default([]),
  leaveTypes: z.array(leaveTypeSchema),
  /** Null: text messages are not set up on the server. `phone`: the number they go to has the right form. */
  smsAlerts: z.object({ on: z.boolean(), phone: z.boolean() }).nullable(),
});
export type MyHr = z.infer<typeof myHrSchema>;

export const employeeOptionsSchema = z.object({
  employees: z.array(refSchema),
  departments: z.array(refSchema),
  schedules: z.array(refSchema).default([]),
  /** CRM accounts not yet linked to an employee. */
  accounts: z.array(refSchema.extend({ email: z.string() })),
});
export type EmployeeOptions = z.infer<typeof employeeOptionsSchema>;
