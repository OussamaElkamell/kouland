import { z } from "zod";
import { ERROR_CODES, idSchema, optionalText } from "./common";
import { PRETAX_KINDS, money, type PretaxKind } from "./payroll-lines";
export * from "./payroll-lines";
import { COUNTRY_CODES, FILING_STATUSES, US_STATES, requiredDate } from "./hr";

// ---- Payroll engine (HR stage 4): pay items, tax rules, workflow, year to date ----

export const EARNING_CATEGORIES = ["REGULAR", "OVERTIME", "BONUS", "COMMISSION", "INCENTIVE", "ALLOWANCE", "HOLIDAY", "PAID_LEAVE", "REIMBURSEMENT", "OTHER"] as const;
export type EarningCategory = (typeof EARNING_CATEGORIES)[number];
export const DEDUCTION_CATEGORIES = ["HEALTH_INSURANCE", "RETIREMENT_PRETAX", "RETIREMENT_POSTTAX", "ADVANCE_REPAYMENT", "GARNISHMENT", "OTHER"] as const;
export type DeductionCategory = (typeof DEDUCTION_CATEGORIES)[number];
export const PAY_ITEM_KINDS = ["EARNING", "DEDUCTION"] as const;
export type PayItemKind = (typeof PAY_ITEM_KINDS)[number];

/** The usual treatment of each deduction category, used for new types. */
export const DEFAULT_PRETAX: Record<DeductionCategory, PretaxKind> = {
  HEALTH_INSURANCE: "ALL",
  RETIREMENT_PRETAX: "INCOME",
  RETIREMENT_POSTTAX: "NONE",
  ADVANCE_REPAYMENT: "NONE",
  GARNISHMENT: "NONE",
  OTHER: "NONE",
};

export const PAY_RUN_KINDS = ["REGULAR", "CORRECTION"] as const;
export type PayRunKind = (typeof PAY_RUN_KINDS)[number];

/** Built-in tax codes. A workspace rule's code is `RULE:<id>`. */
export const TAX_CODES = ["FIT", "SS", "MED", "MED_ADD", "SS_ER", "MED_ER", "FUTA", "CA_PIT", "CA_SDI", "CA_ETT"] as const;
export type TaxCode = (typeof TAX_CODES)[number];

// ---- Built-in tax data (from the official publications; see docs/plans/hr-payroll.md) ----

/** Annual withholding table rows: from `over`, the tax is `base` plus `rate` % of the amount over `over`. */
export type TaxBracket = readonly [over: number, base: number, rate: number];
type ByStatus<T> = { SINGLE: T; MARRIED_JOINTLY: T; HEAD_OF_HOUSEHOLD: T };

export type FederalTaxYear = {
  /** Publication 15-T, Worksheet 1A line 1g (left out when the Step 2 box is checked). */
  standardDeduction: { MARRIED_JOINTLY: number; OTHER: number };
  /** Annual percentage method tables for automated payroll systems, Form W-4 2020 or later. */
  standard: ByStatus<readonly TaxBracket[]>;
  checkbox: ByStatus<readonly TaxBracket[]>;
  socialSecurityWageBase: number;
  /** Optional flat rate for supplemental wages (correction runs). */
  supplementalRate: number;
};

export const FEDERAL_TAX: Record<number, FederalTaxYear> = {
  // Publication 15-T (2026).
  2026: {
    standardDeduction: { MARRIED_JOINTLY: 12900, OTHER: 8600 },
    standard: {
      MARRIED_JOINTLY: [[0, 0, 0], [19300, 0, 10], [44100, 2480, 12], [120100, 11600, 22], [230700, 35932, 24], [422850, 82048, 32], [531750, 116896, 35], [788000, 206583.5, 37]],
      SINGLE: [[0, 0, 0], [7500, 0, 10], [19900, 1240, 12], [57900, 5800, 22], [113200, 17966, 24], [209275, 41024, 32], [263725, 58448, 35], [648100, 192979.25, 37]],
      HEAD_OF_HOUSEHOLD: [[0, 0, 0], [15550, 0, 10], [33250, 1770, 12], [83000, 7740, 22], [121250, 16155, 24], [217300, 39207, 32], [271750, 56631, 35], [656150, 191171, 37]],
    },
    checkbox: {
      MARRIED_JOINTLY: [[0, 0, 0], [16100, 0, 10], [28500, 1240, 12], [66500, 5800, 22], [121800, 17966, 24], [217875, 41024, 32], [272325, 58448, 35], [400450, 103291.75, 37]],
      SINGLE: [[0, 0, 0], [8050, 0, 10], [14250, 620, 12], [33250, 2900, 22], [60900, 8983, 24], [108938, 20512, 32], [136163, 29224, 35], [328350, 96489.63, 37]],
      HEAD_OF_HOUSEHOLD: [[0, 0, 0], [12075, 0, 10], [20925, 885, 12], [45800, 3870, 22], [64925, 8077.5, 24], [112950, 19603.5, 32], [140175, 28315.5, 35], [332375, 95585.5, 37]],
    },
    socialSecurityWageBase: 184500,
    supplementalRate: 22,
  },
  // Publication 15-T (2027).
  2027: {
    standardDeduction: { MARRIED_JOINTLY: 12900, OTHER: 8600 },
    standard: {
      MARRIED_JOINTLY: [[0, 0, 0], [20300, 0, 10], [45900, 2560, 12], [124350, 11974, 22], [238550, 37098, 24], [436950, 84714, 32], [549400, 120698, 35], [813950, 213290.5, 37]],
      SINGLE: [[0, 0, 0], [8000, 0, 10], [20800, 1280, 12], [60025, 5987, 22], [117125, 18549, 24], [216325, 42357, 32], [272550, 60349, 35], [669375, 199237.75, 37]],
      HEAD_OF_HOUSEHOLD: [[0, 0, 0], [16325, 0, 10], [34575, 1825, 12], [85975, 7993, 22], [125425, 16672, 24], [224625, 40480, 32], [280875, 58480, 35], [677675, 197360, 37]],
    },
    checkbox: {
      MARRIED_JOINTLY: [[0, 0, 0], [16600, 0, 10], [29400, 1280, 12], [68625, 5987, 22], [125725, 18549, 24], [224925, 42357, 32], [281150, 60349, 35], [413425, 106645.25, 37]],
      SINGLE: [[0, 0, 0], [8300, 0, 10], [14700, 640, 12], [34313, 2993.5, 22], [62863, 9274.5, 24], [112463, 21178.5, 32], [140575, 30174.5, 35], [338988, 99618.88, 37]],
      HEAD_OF_HOUSEHOLD: [[0, 0, 0], [12463, 0, 10], [21588, 912.5, 12], [47288, 3996.5, 22], [67013, 8336, 24], [116613, 20240, 32], [144738, 29240, 35], [343138, 98680, 37]],
    },
    socialSecurityWageBase: 192300,
    supplementalRate: 22,
  },
};

/** Rates that do not change from year to year (percent). */
export const FICA = { socialSecurity: 6.2, medicare: 1.45, additionalMedicare: 0.9, additionalMedicareOver: 200000, futa: 0.6, futaWageBase: 7000 } as const;

/** California's four Method B columns: single (or dual income married), married with 0–1 or 2+ allowances, head of household. */
type CaColumns = { SINGLE: number; MARRIED_LOW: number; MARRIED_HIGH: number; HEAD_OF_HOUSEHOLD: number };
export type CaliforniaTaxYear = {
  lowIncomeExemption: CaColumns;
  standardDeduction: CaColumns;
  /** Table 2: per additional allowance for estimated deductions. */
  estimatedDeduction: number;
  /** Table 4: tax credit per regular withholding allowance. */
  allowanceCredit: number;
  brackets: ByStatus<readonly TaxBracket[]>;
  /** State disability insurance withheld from all wages (no wage limit since 2024). */
  sdiRate: number;
  /** Employment training tax, employer, on the first $7,000. */
  ettRate: number;
  ettWageBase: number;
  supplementalRate: number;
};

export const CALIFORNIA_TAX: Record<number, CaliforniaTaxYear> = {
  // EDD 2026 Withholding Schedules, Method B (annual payroll period).
  2026: {
    lowIncomeExemption: { SINGLE: 18896, MARRIED_LOW: 18896, MARRIED_HIGH: 37791, HEAD_OF_HOUSEHOLD: 37791 },
    standardDeduction: { SINGLE: 5706, MARRIED_LOW: 5706, MARRIED_HIGH: 11412, HEAD_OF_HOUSEHOLD: 11412 },
    estimatedDeduction: 1000,
    allowanceCredit: 168.3,
    brackets: {
      SINGLE: [[0, 0, 1.1], [11079, 121.87, 2.2], [26264, 455.94, 4.4], [41452, 1124.21, 6.6], [57542, 2186.15, 8.8], [72724, 3522.17, 10.23], [371479, 34084.81, 11.33], [445771, 42502.09, 12.43], [742953, 79441.81, 13.53], [1000000, 114220.27, 14.63]],
      MARRIED_JOINTLY: [[0, 0, 1.1], [22158, 243.74, 2.2], [52528, 911.88, 4.4], [82904, 2248.42, 6.6], [115084, 4372.3, 8.8], [145448, 7044.33, 10.23], [742958, 68169.6, 11.33], [891542, 85004.17, 12.43], [1000000, 98485.5, 13.53], [1485906, 164228.58, 14.63]],
      HEAD_OF_HOUSEHOLD: [[0, 0, 1.1], [22173, 243.9, 2.2], [52530, 911.75, 4.4], [67716, 1579.93, 6.6], [83805, 2641.8, 8.8], [98990, 3978.08, 10.23], [505208, 45534.18, 11.33], [606251, 56982.35, 12.43], [1000000, 105925.35, 13.53], [1010417, 107334.77, 14.63]],
    },
    sdiRate: 1.3,
    ettRate: 0.1,
    ettWageBase: 7000,
    supplementalRate: 6.6,
  },
  // EDD 2027 Withholding Schedules, Method B (annual payroll period).
  2027: {
    lowIncomeExemption: { SINGLE: 19528, MARRIED_LOW: 19528, MARRIED_HIGH: 39056, HEAD_OF_HOUSEHOLD: 39056 },
    standardDeduction: { SINGLE: 5900, MARRIED_LOW: 5900, MARRIED_HIGH: 11800, HEAD_OF_HOUSEHOLD: 11800 },
    estimatedDeduction: 1000,
    allowanceCredit: 173.8,
    brackets: {
      SINGLE: [[0, 0, 1.1], [11456, 126.02, 2.2], [27157, 471.44, 4.4], [42861, 1162.42, 6.6], [59498, 2260.46, 8.8], [75197, 3641.97, 10.23], [384109, 35243.67, 11.33], [460927, 43947.15, 12.43], [768213, 82142.8, 13.53], [1000000, 113503.58, 14.63]],
      MARRIED_JOINTLY: [[0, 0, 1.1], [22912, 252.03, 2.2], [54314, 942.87, 4.4], [85722, 2324.82, 6.6], [118996, 4520.9, 8.8], [150394, 7283.92, 10.23], [768218, 70487.32, 11.33], [921854, 87894.28, 12.43], [1000000, 97607.83, 13.53], [1536426, 170186.27, 14.63]],
      HEAD_OF_HOUSEHOLD: [[0, 0, 1.1], [22927, 252.2, 2.2], [54316, 942.76, 4.4], [70018, 1633.65, 6.6], [86654, 2731.63, 8.8], [102356, 4113.41, 10.23], [522385, 47082.38, 11.33], [626864, 58919.85, 12.43], [1000000, 105300.65, 13.53], [1034000, 109900.85, 14.63]],
    },
    sdiRate: 1.4,
    ettRate: 0.1,
    ettWageBase: 7000,
    supplementalRate: 6.6,
  },
};

/** The table year used for a tax year: the same year, or the closest one before (marked outdated), or the first. */
export function taxYearFor<T>(tables: Record<number, T>, year: number): { year: number; outdated: boolean } {
  const years = Object.keys(tables).map(Number).sort((a, b) => a - b);
  if (years.includes(year)) return { year, outdated: false };
  const before = years.filter((y) => y < year);
  return { year: before.length ? before[before.length - 1]! : years[0]!, outdated: true };
}

// ---- Pay item types ----

export const payItemTypeSchema = z.object({
  id: z.string(),
  kind: z.enum(PAY_ITEM_KINDS),
  category: z.string(),
  /** Null: the category's own name (translated). */
  name: z.string().nullable(),
  /** Earnings only: counted in taxable wages (reimbursements are not). */
  taxable: z.boolean(),
  pretax: z.enum(PRETAX_KINDS),
  isActive: z.boolean(),
});
export type PayItemType = z.infer<typeof payItemTypeSchema>;

/** POST /hr/pay-item-types and PUT /hr/pay-item-types/:id (Payroll edit). */
export const payItemTypeInputSchema = z
  .object({
    kind: z.enum(PAY_ITEM_KINDS),
    category: z.string(),
    name: optionalText(60),
    taxable: z.boolean().default(true),
    pretax: z.enum(PRETAX_KINDS).default("NONE"),
    isActive: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    const categories: readonly string[] = v.kind === "EARNING" ? EARNING_CATEGORIES : DEDUCTION_CATEGORIES;
    if (!categories.includes(v.category)) ctx.addIssue({ code: "custom", path: ["category"], message: ERROR_CODES.invalid });
  })
  .transform((v) => ({ ...v, taxable: v.kind === "EARNING" ? v.taxable : true, pretax: v.kind === "DEDUCTION" ? v.pretax : ("NONE" as const) }));
export type PayItemTypeInput = z.input<typeof payItemTypeInputSchema>;

// ---- Recurring pay items per employee ----

export const employeePayItemSchema = z.object({
  id: z.string(),
  type: payItemTypeSchema,
  /** A fixed amount each pay period, or a percentage of the taxable gross. */
  amount: z.number().nullable(),
  percent: z.number().nullable(),
  startDate: z.string().nullable(),
  endDate: z.string().nullable(),
  /** Stops once this much has been paid or taken in finalized pay runs (advances). */
  totalLimit: z.number().nullable(),
  /** What finalized pay runs have paid or taken so far. */
  totalSoFar: z.number(),
  note: z.string().nullable(),
  isActive: z.boolean(),
});
export type EmployeePayItem = z.infer<typeof employeePayItemSchema>;

const optionalMoney = z
  .union([z.literal(""), z.null(), z.undefined(), money()])
  .transform((v) => (v === "" || v === undefined ? null : v));
const optionalDate = z
  .union([z.literal(""), z.null(), z.undefined(), requiredDate])
  .transform((v) => (v === "" || v === undefined ? null : v));

/** POST /hr/employees/:id/pay-items and PUT /hr/pay-items/:id (Payroll edit). */
export const employeePayItemInputSchema = z
  .object({
    typeId: idSchema,
    amount: optionalMoney,
    percent: z
      .union([z.literal(""), z.null(), z.undefined(), z.coerce.number({ invalid_type_error: ERROR_CODES.invalid }).gt(0, ERROR_CODES.invalid).max(100, ERROR_CODES.invalid)])
      .transform((v) => (v === "" || v === undefined ? null : v)),
    startDate: optionalDate,
    endDate: optionalDate,
    totalLimit: optionalMoney,
    note: optionalText(200),
    isActive: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if ((v.amount === null) === (v.percent === null)) ctx.addIssue({ code: "custom", path: ["amount"], message: ERROR_CODES.required });
    if (v.startDate && v.endDate && v.endDate < v.startDate) ctx.addIssue({ code: "custom", path: ["endDate"], message: ERROR_CODES.date });
  });
export type EmployeePayItemInput = z.input<typeof employeePayItemInputSchema>;

// ---- Tax rules ----

export const TAX_RULE_KINDS = ["INCOME_TAX", "EMPLOYEE_CONTRIBUTION", "EMPLOYER_CONTRIBUTION"] as const;
export type TaxRuleKind = (typeof TAX_RULE_KINDS)[number];

/** Income tax brackets of a workspace rule, on yearly taxable income: `rate` % on the part above `over`. */
export const taxRuleBracketSchema = z.object({
  over: z.coerce.number({ invalid_type_error: ERROR_CODES.amount }).min(0, ERROR_CODES.amount).max(99_999_999, ERROR_CODES.amount),
  rate: z.coerce.number({ invalid_type_error: ERROR_CODES.invalid }).min(0, ERROR_CODES.invalid).max(100, ERROR_CODES.invalid),
});

/** GET /hr/tax-rules: the built-in rules (read only) and the workspace's own. */
export const taxRuleSchema = z.object({
  /** Null for built-in rules. */
  id: z.string().nullable(),
  /** Built-in: a TAX_CODES value; own rules: `RULE:<id>`. */
  code: z.string(),
  builtIn: z.boolean(),
  /** Null for built-in rules: their name comes from the code (translated). */
  name: z.string().nullable(),
  country: z.string(),
  region: z.string().nullable(),
  kind: z.enum(TAX_RULE_KINDS),
  /** Null: every year. */
  year: z.number().int().nullable(),
  rate: z.number().nullable(),
  wageCap: z.number().nullable(),
  brackets: z.array(z.object({ over: z.number(), rate: z.number() })),
  standardDeduction: z.number(),
  allowanceCredit: z.number(),
  /** Built-in: the tax years with official figures. */
  years: z.array(z.number().int()),
  /** A workspace rule replaces the built-in income tax of the same place. */
  replaced: z.boolean(),
  isActive: z.boolean(),
});
export type TaxRule = z.infer<typeof taxRuleSchema>;

/** POST /hr/tax-rules and PUT /hr/tax-rules/:id (Payroll manage). */
export const taxRuleInputSchema = z
  .object({
    name: z.string().trim().min(1, ERROR_CODES.required).max(80, ERROR_CODES.tooLong),
    country: z.string().trim().toUpperCase(),
    region: z
      .string()
      .trim()
      .toUpperCase()
      .max(10, ERROR_CODES.tooLong)
      .nullish()
      .transform((v) => v || null),
    kind: z.enum(TAX_RULE_KINDS),
    year: z
      .union([z.literal(""), z.null(), z.undefined(), z.coerce.number().int().min(2000, ERROR_CODES.invalid).max(2100, ERROR_CODES.invalid)])
      .transform((v) => (v === "" || v === undefined ? null : v)),
    rate: z
      .union([z.literal(""), z.null(), z.undefined(), z.coerce.number({ invalid_type_error: ERROR_CODES.invalid }).min(0, ERROR_CODES.invalid).max(100, ERROR_CODES.invalid)])
      .transform((v) => (v === "" || v === undefined ? null : v)),
    wageCap: optionalMoney,
    brackets: z.array(taxRuleBracketSchema).max(20).default([]),
    standardDeduction: optionalMoney.transform((v) => v ?? 0),
    allowanceCredit: optionalMoney.transform((v) => v ?? 0),
    isActive: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    if (!COUNTRY_CODES.includes(v.country)) ctx.addIssue({ code: "custom", path: ["country"], message: ERROR_CODES.invalid });
    if (v.country === "US" && v.region !== null && !(US_STATES as readonly string[]).includes(v.region)) ctx.addIssue({ code: "custom", path: ["region"], message: ERROR_CODES.invalid });
    // US federal taxes are built in and follow the official tables.
    if (v.country === "US" && v.region === null && v.kind === "INCOME_TAX") ctx.addIssue({ code: "custom", path: ["region"], message: ERROR_CODES.required });
    if (v.kind === "INCOME_TAX") {
      if (v.brackets.length === 0) ctx.addIssue({ code: "custom", path: ["brackets"], message: ERROR_CODES.required });
      const overs = v.brackets.map((b) => b.over);
      if (overs[0] !== 0 || overs.some((o, i) => i > 0 && o <= overs[i - 1]!)) ctx.addIssue({ code: "custom", path: ["brackets"], message: ERROR_CODES.invalid });
    } else if (v.rate === null) ctx.addIssue({ code: "custom", path: ["rate"], message: ERROR_CODES.required });
  });
export type TaxRuleInput = z.input<typeof taxRuleInputSchema>;

// ---- Payslip lines, workflow and year to date ----

/** POST /hr/pay-runs/:id/corrections: an off-cycle run for some employees of a finalized run, holding only the difference. */
export const correctionRunInputSchema = z.object({
  employeeIds: z.array(idSchema).min(1, ERROR_CODES.required).max(500),
  payDate: requiredDate,
  notes: optionalText(2000),
});
export type CorrectionRunInput = z.input<typeof correctionRunInputSchema>;

/** POST /hr/pay-runs/:id/return: sends an approved run back to draft. */
export const payRunReturnSchema = z.object({ reason: z.string().trim().min(1, ERROR_CODES.required).max(500, ERROR_CODES.tooLong) });

/** The state filing status, when it differs from the federal one (California DE 4). */
export const regionPayDetailsSchema = z.object({
  regionFilingStatus: z.enum(FILING_STATUSES).nullable(),
  regionDeductionAllowances: z.number().int(),
});
