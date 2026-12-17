import { z } from "zod";
import { ERROR_CODES, idSchema, refSchema } from "./common";
import { PAPER_SIZES } from "./portal";

// HR reports (attendance, timesheets, payroll), the audit log and the privacy notice.

const optionalId = z.preprocess((v) => (v === "" ? undefined : v), idSchema.optional());
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, ERROR_CODES.date).refine((v) => !Number.isNaN(Date.parse(v)), ERROR_CODES.date);
const optionalDay = z.preprocess((v) => (v === "" ? undefined : v), day.optional());
const DAY_MS = 86_400_000;
const span = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY_MS;

/** GET /hr/dashboard. Without dates: this month so far. At most 93 days. */
export const hrDashboardQuerySchema = z
  .object({ departmentId: optionalId, employeeId: optionalId, from: optionalDay, to: optionalDay })
  .refine((v) => Boolean(v.from) === Boolean(v.to), { path: ["to"], message: ERROR_CODES.required })
  .refine((v) => !v.from || !v.to || (v.to >= v.from && span(v.from, v.to) <= 92), { path: ["to"], message: ERROR_CODES.date });
export type HrDashboardQuery = z.input<typeof hrDashboardQuerySchema>;

export const HR_REPORTS = ["attendance", "timesheets", "payroll"] as const;
export type HrReportKind = (typeof HR_REPORTS)[number];
/** `json` is the preview on the screen. */
export const REPORT_FORMATS = ["json", "csv", "pdf"] as const;

/**
 * GET /hr/reports/:kind. Attendance: one line per person and day (at most 93 days). Timesheets: pay periods that
 * start between the dates. Payroll: finalized pay runs paid between the dates. At most 366 days for both.
 */
export const hrReportQuerySchema = z
  .object({
    from: day,
    to: day,
    departmentId: optionalId,
    employeeId: optionalId,
    format: z.enum(REPORT_FORMATS).default("json"),
    size: z.enum(PAPER_SIZES).default("letter"),
  })
  .refine((v) => v.to >= v.from && span(v.from, v.to) <= 366, { path: ["to"], message: ERROR_CODES.date });
export type HrReportQuery = z.input<typeof hrReportQuerySchema>;

/** `hours` are decimal hours. Dates are YYYY-MM-DD; the screen and the PDF word them. */
export const REPORT_COLUMN_TYPES = ["text", "date", "hours", "minutes", "number", "money"] as const;
export const hrReportSchema = z.object({
  kind: z.enum(HR_REPORTS),
  title: z.string(),
  columns: z.array(z.object({ key: z.string(), label: z.string(), type: z.enum(REPORT_COLUMN_TYPES) })),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))),
  /** One line of totals; payroll has one per currency. */
  totals: z.array(z.array(z.union([z.string(), z.number(), z.null()]))),
  /** The currency of each row's amounts, for payroll (same order as `rows`, then `totals`). */
  currencies: z.array(z.string()),
});
export type HrReport = z.infer<typeof hrReportSchema>;

/** GET /hr/reports/options: the reports the person may open and whom they can choose. */
export const hrReportOptionsSchema = z.object({ kinds: z.array(z.enum(HR_REPORTS)), employees: z.array(refSchema), departments: z.array(refSchema) });
export type HrReportOptions = z.infer<typeof hrReportOptionsSchema>;

// ---- Audit log ----

/** Every recorded action, by area. Those of `pay` are only shown to people with Payroll access. */
export const AUDIT_ACTIONS = {
  people: ["employee.created", "employee.removed", "status.changed", "photo.updated", "photo.removed", "document.added", "document.removed", "privacy.accepted", "sms.changed"],
  time: ["attendance.corrected", "correction.refused", "timesheet.approved", "timesheet.reopened", "leave.decided"],
  pay: [
    "pay.changed",
    "payDetails.updated",
    "bank.viewed",
    "payrun.created",
    "payrun.approved",
    "payrun.returned",
    "payrun.finalized",
    "payrun.removed",
    "reimbursement.decided",
    "report.payroll",
  ],
  system: ["settings.updated", "retention.photos", "retention.documents", "report.attendance", "report.timesheets"],
} as const;
export const AUDIT_AREAS = ["people", "time", "pay", "system"] as const;
export type AuditArea = (typeof AUDIT_AREAS)[number];

export const auditQuerySchema = z.object({
  area: z.preprocess((v) => (v === "" ? undefined : v), z.enum(AUDIT_AREAS).optional()),
  employeeId: optionalId,
  from: optionalDay,
  to: optionalDay,
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type AuditQuery = z.input<typeof auditQuerySchema>;

export const auditEntrySchema = z.object({
  id: z.string(),
  action: z.string(),
  /** Null: the system itself (retention), or an account since deleted. */
  actor: z.string().nullable(),
  employee: refSchema.nullable(),
  details: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;
export const auditPageSchema = z.object({ items: z.array(auditEntrySchema), total: z.number().int(), page: z.number().int(), pageSize: z.number().int() });

// ---- The employee's own choices ----

/** POST /hr/me/privacy-notice: the version that was on the screen. */
export const privacyAcceptSchema = z.object({ version: z.coerce.number().int().min(1) });
/** PUT /hr/me/sms-alerts */
export const smsAlertsSchema = z.object({ on: z.boolean() });
