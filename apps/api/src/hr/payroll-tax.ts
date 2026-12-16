import { CALIFORNIA_TAX, FEDERAL_TAX, FICA, taxYearFor, type PayslipLine, type TaxBracket } from "@kouland/contracts";

// Payroll tax engine (HR stage 4). Pure: the service gives it the payslip, the W-4 and year-to-date wages.
//
// US federal income tax follows Publication 15-T, Worksheet 1A (percentage method for automated payroll systems,
// Form W-4 2020 or later). California follows EDD Method B with the annual tables (allowed by the EDD: annualize,
// compute, divide by pay periods). Social Security, Medicare (with the additional 0.9 % over $200,000) and FUTA use the
// year's wage bases. Workspace rules add income taxes (brackets) and flat contributions for other places.

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export type FilingStatus = "SINGLE" | "MARRIED_JOINTLY" | "HEAD_OF_HOUSEHOLD";

export type W4 = {
  filingStatus: FilingStatus;
  multipleJobs: boolean;
  dependentsAmount: number;
  otherIncome: number;
  deductionsAmount: number;
  extraWithholding: number;
  exempt: boolean;
  regionFilingStatus: FilingStatus | null;
  regionAllowances: number;
  regionDeductionAllowances: number;
  regionExtra: number;
};

export const DEFAULT_W4: W4 = {
  filingStatus: "SINGLE",
  multipleJobs: false,
  dependentsAmount: 0,
  otherIncome: 0,
  deductionsAmount: 0,
  extraWithholding: 0,
  exempt: false,
  regionFilingStatus: null,
  regionAllowances: 0,
  regionDeductionAllowances: 0,
  regionExtra: 0,
};

/** A workspace tax rule, as the engine needs it. */
export type OwnTaxRule = {
  id: string;
  name: string;
  country: string;
  region: string | null;
  kind: "INCOME_TAX" | "EMPLOYEE_CONTRIBUTION" | "EMPLOYER_CONTRIBUTION";
  year: number | null;
  rate: number | null;
  wageCap: number | null;
  brackets: { over: number; rate: number }[];
  standardDeduction: number;
  allowanceCredit: number;
};

export type TaxInput = {
  /** The pay date's year. */
  year: number;
  periods: number;
  /** Correction runs: income taxes at the flat supplemental rates instead of the annualized tables. */
  supplemental: boolean;
  country: string;
  region: string | null;
  w4: W4;
  /** Wages figured on this payslip (see wagesOf). */
  wages: Wages;
  /** Wages each code was already figured on this year (finalized runs), for the wage bases. */
  ytdBases: Record<string, number>;
  rules: OwnTaxRule[];
};

export type Wages = {
  /** Taxable earnings minus deductions taken before income taxes. */
  income: number;
  /** Taxable earnings minus deductions taken before all taxes (Social Security, Medicare, SDI, FUTA…). */
  social: number;
};

export type TaxResult = {
  lines: PayslipLine[];
  /** The year of the federal tables used, and whether it is older than the pay date's year. */
  taxYear: number | null;
  outdated: boolean;
};

const line = (kind: "TAX" | "EMPLOYER", category: string, amount: number, base: number, label: string | null = null): PayslipLine => ({
  kind,
  category,
  label,
  amount: round2(amount),
  typeId: null,
  pretax: "NONE",
  taxable: true,
  hours: null,
  rate: null,
  percent: null,
  recurringId: null,
  expenseId: null,
  auto: true,
  base: round2(base),
});

/** Tax on a yearly amount from bracket rows `[over, base, rate %]`. */
export function fromBrackets(rows: readonly TaxBracket[], amount: number): number {
  if (amount <= 0) return 0;
  let row = rows[0]!;
  for (const r of rows) if (amount >= r[0]) row = r;
  return row[1] + ((amount - row[0]) * row[2]) / 100;
}

/** Progressive tax on a yearly amount from `{ over, rate }` steps (workspace rules). */
export function progressive(steps: { over: number; rate: number }[], amount: number): number {
  let tax = 0;
  steps.forEach((s, i) => {
    const top = steps[i + 1]?.over ?? Infinity;
    if (amount > s.over) tax += ((Math.min(amount, top) - s.over) * s.rate) / 100;
  });
  return tax;
}

/** Federal income tax for one pay period: Publication 15-T, Worksheet 1A (Form W-4 2020 or later). */
export function federalIncomeTax(year: number, periods: number, wages: number, w4: W4): number {
  if (w4.exempt || wages <= 0) return 0;
  const t = FEDERAL_TAX[year]!;
  const annual = wages * periods + w4.otherIncome; // 1c + 1d
  const deduction = w4.multipleJobs ? 0 : w4.filingStatus === "MARRIED_JOINTLY" ? t.standardDeduction.MARRIED_JOINTLY : t.standardDeduction.OTHER; // 1g
  const adjusted = Math.max(0, annual - (w4.deductionsAmount + deduction)); // 1i
  const table = (w4.multipleJobs ? t.checkbox : t.standard)[w4.filingStatus];
  const tentative = round2(fromBrackets(table, adjusted) / periods); // 2h
  const afterCredits = Math.max(0, tentative - round2(w4.dependentsAmount / periods)); // 3c
  return round2(afterCredits + w4.extraWithholding); // 4b
}

/** California income tax for one pay period: EDD Method B with the annual tables. */
export function californiaIncomeTax(year: number, periods: number, wages: number, w4: W4): number {
  const t = CALIFORNIA_TAX[year]!;
  const status = w4.regionFilingStatus ?? w4.filingStatus;
  const column = status === "HEAD_OF_HOUSEHOLD" ? "HEAD_OF_HOUSEHOLD" : status === "MARRIED_JOINTLY" ? (w4.regionAllowances >= 2 ? "MARRIED_HIGH" : "MARRIED_LOW") : "SINGLE";
  const annual = wages * periods;
  // Step 1: no withholding at or under the low income exemption.
  if (annual <= t.lowIncomeExemption[column]) return round2(w4.regionExtra);
  // Steps 2–3: estimated deduction allowances, then the standard deduction.
  const taxable = Math.max(0, annual - w4.regionDeductionAllowances * t.estimatedDeduction - t.standardDeduction[column]);
  // Steps 4–5: tax from the rate table, less the credit for regular allowances.
  const computed = round2(fromBrackets(t.brackets[status], taxable));
  const yearly = Math.max(0, computed - round2(w4.regionAllowances * t.allowanceCredit));
  return round2(round2(yearly / periods) + w4.regionExtra);
}

/** The part of `amount` under the yearly wage base, given what was already counted this year. */
function underCap(amount: number, ytd: number, cap: number | null): number {
  if (cap === null) return amount;
  return Math.max(0, Math.min(amount, cap - ytd));
}

/** All taxes of one payslip, employee and employer. */
export function calculateTaxes(input: TaxInput): TaxResult {
  const { ytdBases, w4 } = input;
  // Only a correction takes wages back. In a regular run, pre-tax deductions over the earnings leave nothing to tax.
  const wages = input.supplemental ? input.wages : { income: Math.max(0, input.wages.income), social: Math.max(0, input.wages.social) };
  const out: PayslipLine[] = [];
  const ytd = (code: string) => ytdBases[code] ?? 0;
  let taxYear: number | null = null;
  let outdated = false;

  const ownIncome = (country: string, region: string | null) =>
    input.rules.find((r) => r.kind === "INCOME_TAX" && r.country === country && r.region === region && (r.year === null || r.year === input.year));

  if (input.country === "US") {
    const fed = taxYearFor(FEDERAL_TAX, input.year);
    taxYear = fed.year;
    outdated = fed.outdated;
    const f = FEDERAL_TAX[fed.year]!;
    // Federal income tax.
    const fit = input.supplemental ? (w4.exempt ? 0 : (Math.max(0, wages.income) * f.supplementalRate) / 100) : federalIncomeTax(fed.year, input.periods, wages.income, w4);
    out.push(line("TAX", "FIT", fit, wages.income));
    // Social Security, employee and employer, up to the wage base.
    const ssWages = wages.social >= 0 ? underCap(wages.social, ytd("SS"), f.socialSecurityWageBase) : Math.max(wages.social, -ytd("SS"));
    out.push(line("TAX", "SS", (ssWages * FICA.socialSecurity) / 100, ssWages));
    out.push(line("EMPLOYER", "SS_ER", (ssWages * FICA.socialSecurity) / 100, ssWages));
    // Medicare, both sides, no wage base; the employee pays 0.9 % more on wages over $200,000 in the year.
    out.push(line("TAX", "MED", (wages.social * FICA.medicare) / 100, wages.social));
    out.push(line("EMPLOYER", "MED_ER", (wages.social * FICA.medicare) / 100, wages.social));
    const over = (total: number) => Math.max(0, total - FICA.additionalMedicareOver);
    const addBase = over(ytd("MED") + wages.social) - over(ytd("MED"));
    if (addBase !== 0) out.push(line("TAX", "MED_ADD", (addBase * FICA.additionalMedicare) / 100, addBase));
    // FUTA (employer) on the first $7,000.
    const futaWages = wages.social >= 0 ? underCap(wages.social, ytd("FUTA"), FICA.futaWageBase) : Math.max(wages.social, -ytd("FUTA"));
    out.push(line("EMPLOYER", "FUTA", (futaWages * FICA.futa) / 100, futaWages));

    if (input.region === "CA") {
      const caYear = taxYearFor(CALIFORNIA_TAX, input.year).year;
      const ca = CALIFORNIA_TAX[caYear]!;
      if (!ownIncome("US", "CA")) {
        const pit = input.supplemental ? (Math.max(0, wages.income) * ca.supplementalRate) / 100 : californiaIncomeTax(caYear, input.periods, wages.income, w4);
        out.push(line("TAX", "CA_PIT", pit, wages.income));
      }
      out.push(line("TAX", "CA_SDI", (wages.social * ca.sdiRate) / 100, wages.social));
      const ettWages = wages.social >= 0 ? underCap(wages.social, ytd("CA_ETT"), ca.ettWageBase) : Math.max(wages.social, -ytd("CA_ETT"));
      out.push(line("EMPLOYER", "CA_ETT", (ettWages * ca.ettRate) / 100, ettWages));
    }
  }

  // Workspace rules for the employee's country, and for their state or region.
  for (const r of input.rules) {
    if (r.country !== input.country || (r.region !== null && r.region !== input.region) || (r.year !== null && r.year !== input.year)) continue;
    const code = `RULE:${r.id}`;
    if (r.kind === "INCOME_TAX") {
      if (ownIncome(r.country, r.region) !== r) continue; // the first matching rule for a place
      let amount: number;
      if (input.supplemental) amount = (Math.max(0, wages.income) * (r.brackets[r.brackets.length - 1]?.rate ?? 0)) / 100;
      else {
        const yearly = progressive(r.brackets, Math.max(0, wages.income * input.periods - r.standardDeduction));
        amount = Math.max(0, round2(yearly) - r.allowanceCredit * w4.regionAllowances) / input.periods;
      }
      out.push(line("TAX", code, amount, wages.income, r.name));
    } else {
      const subject = wages.social >= 0 ? underCap(wages.social, ytd(code), r.wageCap) : Math.max(wages.social, -ytd(code));
      out.push(line(r.kind === "EMPLOYER_CONTRIBUTION" ? "EMPLOYER" : "TAX", code, (subject * (r.rate ?? 0)) / 100, subject, r.name));
    }
  }
  return { lines: out, taxYear, outdated };
}

/** Taxable wages from the earnings and deductions of a payslip. */
export function wagesOf(lines: PayslipLine[]): Wages {
  const taxable = lines.filter((l) => l.kind === "EARNING" && l.taxable).reduce((s, l) => s + l.amount, 0);
  const pre = (kinds: string[]) => lines.filter((l) => l.kind === "DEDUCTION" && kinds.includes(l.pretax)).reduce((s, l) => s + l.amount, 0);
  return { income: round2(taxable - pre(["INCOME", "ALL"])), social: round2(taxable - pre(["ALL"])) };
}

/** Gross, employee taxes, other deductions, net and employer taxes. */
export function totalsOf(lines: PayslipLine[]) {
  const sum = (kind: string) => round2(lines.filter((l) => l.kind === kind).reduce((s, l) => s + l.amount, 0));
  const gross = sum("EARNING");
  const taxes = sum("TAX");
  const deductions = sum("DEDUCTION");
  return { gross, taxes, deductions, net: round2(gross - taxes - deductions), employerTaxes: sum("EMPLOYER") };
}

/** The wages each tax was figured on, to carry the year's wage bases forward. */
export function basesOf(lines: PayslipLine[]): Record<string, number> {
  const bases: Record<string, number> = {};
  for (const l of lines) {
    if ((l.kind !== "TAX" && l.kind !== "EMPLOYER") || !l.category || l.base === null) continue;
    // Employer Social Security shares the employee's base.
    if (l.category === "SS_ER" || l.category === "MED_ER") continue;
    bases[l.category] = round2((bases[l.category] ?? 0) + l.base);
  }
  return bases;
}
