import { z } from "zod";
import { amount, ERROR_CODES, idSchema, optionalDate, optionalEmail, optionalPhone, optionalText, pageQuery, refSchema, text } from "./common";

// ---- HR: Kouland's own employees (US): records, time off and payroll records ----

export const EMPLOYMENT_TYPES_HR = ["FULL_TIME", "PART_TIME", "CONTRACTOR", "INTERN"] as const;
export const EMPLOYEE_STATUSES = ["ACTIVE", "ON_LEAVE", "TERMINATED"] as const;
export const PAY_TYPES = ["SALARY", "HOURLY"] as const;
export const PAY_FREQUENCIES = ["WEEKLY", "BIWEEKLY", "SEMIMONTHLY", "MONTHLY"] as const;
export type PayFrequency = (typeof PAY_FREQUENCIES)[number];
/** Pay periods in a year for each frequency (US). */
export const PERIODS_PER_YEAR: Record<PayFrequency, number> = { WEEKLY: 52, BIWEEKLY: 26, SEMIMONTHLY: 24, MONTHLY: 12 };
export const DOCUMENT_CATEGORIES = ["CONTRACT", "IDENTITY", "TAX_FORM", "CERTIFICATE", "OTHER"] as const;
export const LEAVE_STATUSES = ["PENDING", "APPROVED", "REFUSED", "CANCELLED"] as const;
export const PAY_RUN_STATUSES = ["DRAFT", "FINALIZED"] as const;

const requiredDate = z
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
  firstName: z.string(),
  lastName: z.string(),
  name: z.string(),
  jobTitle: z.string(),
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
  personalEmail: z.string().nullable(),
  phone: z.string().nullable(),
  endDate: z.string().nullable(),
  dateOfBirth: z.string().nullable(),
  payType: z.enum(PAY_TYPES),
  payRate: z.number(),
  payFrequency: z.enum(PAY_FREQUENCIES),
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

export const EMPLOYEE_VIEWS = ["current", "ACTIVE", "ON_LEAVE", "TERMINATED", "all"] as const;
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

/** POST /hr/employees and PUT /hr/employees/:id (HR). */
export const employeeInputSchema = z
  .object({
    firstName: text(80),
    lastName: text(80),
    workEmail: optionalEmail,
    jobTitle: text(120),
    departmentId: idSchema.nullish().transform((v) => v ?? null),
    managerId: idSchema.nullish().transform((v) => v ?? null),
    userId: idSchema.nullish().transform((v) => v ?? null),
    employmentType: z.enum(EMPLOYMENT_TYPES_HR).default("FULL_TIME"),
    status: z.enum(EMPLOYEE_STATUSES).default("ACTIVE"),
    startDate: requiredDate,
    endDate: optionalDate,
    dateOfBirth: optionalDate,
    payType: z.enum(PAY_TYPES).default("SALARY"),
    payRate: amount,
    payFrequency: z.enum(PAY_FREQUENCIES).default("BIWEEKLY"),
    notes: optionalText(5000),
    ...selfFields,
  })
  .refine((value) => !value.endDate || value.endDate >= value.startDate, { path: ["endDate"], message: ERROR_CODES.date });
export type EmployeeInput = z.input<typeof employeeInputSchema>;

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

export const payslipLineSchema = z.object({
  kind: z.enum(["EARNING", "DEDUCTION"]),
  label: text(80),
  amount: amount,
});
export type PayslipLine = z.output<typeof payslipLineSchema>;

export const payRunRefSchema = z.object({ id: z.string(), periodStart: z.string(), periodEnd: z.string(), payDate: z.string(), status: z.enum(PAY_RUN_STATUSES) });

export const payslipSchema = z.object({
  id: z.string(),
  payRun: payRunRefSchema,
  employee: refSchema,
  jobTitle: z.string(),
  payType: z.enum(PAY_TYPES),
  payRate: z.number(),
  payFrequency: z.enum(PAY_FREQUENCIES),
  hours: z.number().nullable(),
  lines: z.array(payslipLineSchema),
  gross: z.number(),
  deductions: z.number(),
  net: z.number(),
  currency: z.string(),
});
export type Payslip = z.infer<typeof payslipSchema>;

export const payRunSummarySchema = z.object({
  id: z.string(),
  periodStart: z.string(),
  periodEnd: z.string(),
  payDate: z.string(),
  payFrequency: z.enum(PAY_FREQUENCIES),
  status: z.enum(PAY_RUN_STATUSES),
  employeeCount: z.number().int(),
  totalGross: z.number(),
  totalNet: z.number(),
  createdAt: z.string(),
});
export type PayRunSummary = z.infer<typeof payRunSummarySchema>;

export const payRunDetailSchema = payRunSummarySchema.extend({
  notes: z.string().nullable(),
  totalDeductions: z.number(),
  finalizedAt: z.string().nullable(),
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

/** PUT /hr/payslips/:id (draft runs only). */
export const payslipInputSchema = z.object({
  hours: z.union([z.literal(""), z.null(), z.undefined(), z.coerce.number().min(0, ERROR_CODES.invalid).max(1000, ERROR_CODES.invalid)]).transform((v) => (v === "" || v === undefined ? null : v)),
  lines: z.array(payslipLineSchema).max(30),
});
export type PayslipInput = z.input<typeof payslipInputSchema>;

// ---- My HR (self-service) ----

/** GET /hr/me */
export const myHrSchema = z.object({
  /** Null when the signed-in account is not linked to an employee record. */
  employee: employeeProfileSchema.nullable(),
  balances: z.array(leaveBalanceSchema),
  requests: z.array(leaveRequestSchema),
  /** Payslips of finalized pay runs, newest first. */
  payslips: z.array(payslipSchema.omit({ lines: true }).extend({ lines: z.array(payslipLineSchema) })),
  /** Requests waiting for the person as a manager. */
  teamRequests: z.array(leaveRequestSchema),
  leaveTypes: z.array(leaveTypeSchema),
});
export type MyHr = z.infer<typeof myHrSchema>;

export const employeeOptionsSchema = z.object({
  employees: z.array(refSchema),
  departments: z.array(refSchema),
  /** CRM accounts not yet linked to an employee. */
  accounts: z.array(refSchema.extend({ email: z.string() })),
});
export type EmployeeOptions = z.infer<typeof employeeOptionsSchema>;
