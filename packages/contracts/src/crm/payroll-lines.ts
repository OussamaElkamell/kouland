import { z } from "zod";
import { ERROR_CODES, optionalText } from "./common";

// Payslip lines and year-to-date figures (kept apart from payroll.ts so hr.ts can use them without a circular import).

/**
 * What a deduction is taken before. NONE: after all taxes. INCOME: before income taxes only (traditional 401(k)).
 * ALL: before income taxes, Social Security, Medicare and other wage-based contributions (section 125 health plans).
 */
export const PRETAX_KINDS = ["NONE", "INCOME", "ALL"] as const;
export type PretaxKind = (typeof PRETAX_KINDS)[number];

/** Payslip lines. TAX: withheld from the employee. EMPLOYER: paid by the company on top (not in the net). */
export const PAYSLIP_LINE_KINDS = ["EARNING", "DEDUCTION", "TAX", "EMPLOYER"] as const;
export type PayslipLineKind = (typeof PAYSLIP_LINE_KINDS)[number];

export const money = (signed = false) =>
  z
    .union([z.number(), z.string().trim().min(1, ERROR_CODES.required)], { invalid_type_error: ERROR_CODES.amount })
    .pipe(
      z.coerce
        .number({ invalid_type_error: ERROR_CODES.amount })
        .min(signed ? -9_999_999.99 : 0, ERROR_CODES.amount)
        .max(9_999_999.99, ERROR_CODES.amount)
        .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, ERROR_CODES.amount),
    );

export const payslipLineSchema = z.object({
  kind: z.enum(PAYSLIP_LINE_KINDS),
  /** Earnings and deductions: their category. Taxes: their code. */
  category: z.string().nullable().default(null),
  /** Custom wording; null shows the category's or tax's name. */
  label: z.string().nullable().default(null),
  amount: z.number(),
  typeId: z.string().nullable().default(null),
  /** Deductions: what they are taken before. Earnings: whether they count as taxable wages. */
  pretax: z.enum(PRETAX_KINDS).default("NONE"),
  taxable: z.boolean().default(true),
  hours: z.number().nullable().default(null),
  rate: z.number().nullable().default(null),
  /** A percentage of the taxable gross (recurring retirement contributions). */
  percent: z.number().nullable().default(null),
  recurringId: z.string().nullable().default(null),
  /** The approved reimbursement request this line pays. */
  expenseId: z.string().nullable().default(null),
  /** Calculated by the CRM. False: entered or overridden by a person, kept on recalculation. */
  auto: z.boolean().default(false),
  /** Taxes: the wages the tax was figured on. */
  base: z.number().nullable().default(null),
});
export type PayslipLine = z.output<typeof payslipLineSchema>;

/** A line sent back by the pay run screen. Amounts may be negative only in correction runs. */
export const payslipLineInputSchema = z.object({
  kind: z.enum(["EARNING", "DEDUCTION"]),
  category: z.string(),
  label: optionalText(80),
  amount: money(true),
  typeId: z.string().nullable().optional(),
  hours: z
    .union([z.literal(""), z.null(), z.undefined(), z.coerce.number().min(0, ERROR_CODES.invalid).max(1000, ERROR_CODES.invalid)])
    .transform((v) => (v === "" || v === undefined ? null : v)),
  percent: z.number().nullable().optional(),
  recurringId: z.string().nullable().optional(),
  expenseId: z.string().nullable().optional(),
  auto: z.boolean().default(false),
});

/** PUT /hr/payslips/:id (draft runs only). Taxes are recalculated; `taxOverrides` fixes a tax by hand (null: calculated). */
export const payslipInputSchema = z.object({
  hours: z.union([z.literal(""), z.null(), z.undefined(), z.coerce.number().min(0, ERROR_CODES.invalid).max(1000, ERROR_CODES.invalid)]).transform((v) => (v === "" || v === undefined ? null : v)),
  lines: z.array(payslipLineInputSchema).max(40),
  taxOverrides: z.record(z.string(), money(true).nullable()).default({}),
});
export type PayslipInput = z.input<typeof payslipInputSchema>;

/** Year-to-date figures for one employee (finalized pay runs whose pay date is in the year). */
export const ytdLineSchema = z.object({ kind: z.enum(PAYSLIP_LINE_KINDS), category: z.string().nullable(), label: z.string().nullable(), amount: z.number() });
export const ytdSchema = z.object({
  year: z.number().int(),
  gross: z.number(),
  taxes: z.number(),
  deductions: z.number(),
  net: z.number(),
  employerTaxes: z.number(),
  lines: z.array(ytdLineSchema),
});
export type Ytd = z.infer<typeof ytdSchema>;

