import { z } from "zod";
import { ERROR_CODES, idSchema, optionalText, refSchema, text } from "./common";
import { PAY_FREQUENCIES, PAY_TYPES, requiredDate } from "./hr";
import { money } from "./payroll-lines";

// The employee portal (My HR): paystub PDFs, salary history, reimbursements and announcements.

export const PAPER_SIZES = ["letter", "a4"] as const;
export type PaperSize = (typeof PAPER_SIZES)[number];

/** GET /hr/payslips/:id/pdf */
export const paystubQuerySchema = z.object({ size: z.enum(PAPER_SIZES).default("letter"), download: z.string().optional() });

/** "PS-000042", shown on the paystub; versions after the first are corrections. */
export const paystubNumber = (seq: number) => `PS-${String(seq).padStart(6, "0")}`;

/** GET /hr/me/salary-history: the person's pay over time, newest first. HR's reasons are not included. */
export const salaryChangeSchema = z.object({
  id: z.string(),
  effectiveDate: z.string(),
  payType: z.enum(PAY_TYPES),
  payRate: z.number(),
  payFrequency: z.enum(PAY_FREQUENCIES),
  currency: z.string(),
});
export type SalaryChange = z.infer<typeof salaryChangeSchema>;

// ---- Reimbursements ----

export const REIMBURSEMENT_STATUSES = ["PENDING", "APPROVED", "REFUSED", "CANCELLED"] as const;
export type ReimbursementStatus = (typeof REIMBURSEMENT_STATUSES)[number];
export const REIMBURSEMENT_VIEWS = ["pending", "topay", "all"] as const;

export const reimbursementSchema = z.object({
  id: z.string(),
  employee: refSchema,
  amount: z.number(),
  currency: z.string(),
  expenseDate: z.string(),
  description: z.string(),
  status: z.enum(REIMBURSEMENT_STATUSES),
  hasReceipt: z.boolean(),
  decisionNote: z.string().nullable(),
  decidedBy: z.string().nullable(),
  /** The pay date of the finalized pay run that paid it. */
  paidOn: z.string().nullable(),
  /** It is in a pay run that is not finalized yet. */
  inPayRun: z.boolean(),
  createdAt: z.string(),
  /** Never one's own request, except for administrators. */
  canDecide: z.boolean(),
});
export type Reimbursement = z.infer<typeof reimbursementSchema>;

/** POST /hr/me/reimbursements (multipart, with the receipt as `file`). */
export const reimbursementInputSchema = z.object({
  amount: money().refine((v) => v > 0, ERROR_CODES.amount),
  expenseDate: requiredDate,
  description: text(200),
});
export type ReimbursementInput = z.input<typeof reimbursementInputSchema>;

export const reimbursementListQuerySchema = z.object({ view: z.enum(REIMBURSEMENT_VIEWS).default("pending") });

/** POST /hr/reimbursements/:id/decision (Payroll edit). Refusing needs a reason. */
export const reimbursementDecisionSchema = z
  .object({ status: z.enum(["APPROVED", "REFUSED"]), note: optionalText(500) })
  .refine((v) => v.status === "APPROVED" || v.note, { path: ["note"], message: ERROR_CODES.required });
export type ReimbursementDecisionInput = z.input<typeof reimbursementDecisionSchema>;

/** Receipts: a photo or a PDF. */
export const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
export const RECEIPT_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";

// ---- Announcements ----

export const announcementSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  /** Null: everyone. */
  department: refSchema.nullable(),
  isPinned: z.boolean(),
  expiresOn: z.string().nullable(),
  expired: z.boolean(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
});
export type Announcement = z.infer<typeof announcementSchema>;

export const announcementInputSchema = z.object({
  title: text(120),
  body: text(5000),
  departmentId: z
    .union([z.literal(""), idSchema])
    .nullish()
    .transform((v) => v || null),
  isPinned: z.boolean().default(false),
  expiresOn: z
    .union([z.literal(""), requiredDate])
    .nullish()
    .transform((v) => v || null),
});
export type AnnouncementInput = z.input<typeof announcementInputSchema>;

/** GET /hr/me/attendance/days: one's own days and photos, at most two months at a time. */
export const myDaysQuerySchema = z
  .object({ from: requiredDate, to: requiredDate })
  .refine((v) => v.to >= v.from && Date.parse(v.to) - Date.parse(v.from) <= 62 * 86_400_000, { path: ["to"], message: ERROR_CODES.date });
export type MyDaysQuery = z.input<typeof myDaysQuerySchema>;
