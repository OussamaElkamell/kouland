import type { PayslipLine } from "@kouland/contracts";
import { basesOf, calculateTaxes, californiaIncomeTax, DEFAULT_W4, federalIncomeTax, progressive, totalsOf, wagesOf, type TaxInput, type W4 } from "./payroll-tax";

const w4 = (v: Partial<W4> = {}): W4 => ({ ...DEFAULT_W4, ...v });
const amountOf = (lines: PayslipLine[], code: string) => lines.find((l) => l.category === code)?.amount;
const input = (v: Partial<TaxInput>): TaxInput => ({ year: 2026, periods: 26, supplemental: false, country: "US", region: null, w4: w4(), wages: { income: 2000, social: 2000 }, ytdBases: {}, rules: [], ...v });

describe("federal income tax (Publication 15-T, Worksheet 1A)", () => {
  it("single, biweekly $2,000 (2026)", () => {
    // (52,000 − 8,600) = 43,400 → 1,240 + 12 % × 23,500 = 4,060 → ÷ 26
    expect(federalIncomeTax(2026, 26, 2000, w4())).toBe(156.15);
  });
  it("married filing jointly, monthly $6,000 with $4,000 of dependents (2026)", () => {
    // (72,000 − 12,900) = 59,100 → 2,480 + 12 % × 15,000 = 4,280 → ÷ 12 = 356.67, less 333.33
    expect(federalIncomeTax(2026, 12, 6000, w4({ filingStatus: "MARRIED_JOINTLY", dependentsAmount: 4000 }))).toBe(23.34);
  });
  it("Step 2 box checked: no standard deduction, the checkbox table (2026)", () => {
    // 52,000 → 2,900 + 22 % × 18,750 = 7,025 → ÷ 52
    expect(federalIncomeTax(2026, 52, 1000, w4({ multipleJobs: true }))).toBe(135.1);
  });
  it("adds 4(a), subtracts 4(b), adds 4(c); exempt pays nothing", () => {
    // (52,000 + 5,000 − 3,000 − 8,600) = 45,400 → 1,240 + 12 % × 25,500 = 4,300 → ÷ 26 = 165.38, + 20
    expect(federalIncomeTax(2026, 26, 2000, w4({ otherIncome: 5000, deductionsAmount: 3000, extraWithholding: 20 }))).toBe(185.38);
    expect(federalIncomeTax(2026, 26, 2000, w4({ exempt: true, extraWithholding: 20 }))).toBe(0);
  });
  it("2027 tables: head of household, weekly $1,500", () => {
    // (78,000 − 8,600) = 69,400 → 1,825 + 12 % × 34,825 = 6,004 → ÷ 52
    expect(federalIncomeTax(2027, 52, 1500, w4({ filingStatus: "HEAD_OF_HOUSEHOLD" }))).toBe(115.46);
  });
});

describe("California income tax (EDD Method B, annual tables)", () => {
  const married4 = w4({ filingStatus: "MARRIED_JOINTLY", regionAllowances: 4 });
  it("matches the EDD's 2026 examples E and F", () => {
    expect(californiaIncomeTax(2026, 24, 2400, married4)).toBe(4.13);
    expect(californiaIncomeTax(2026, 12, 4750, married4)).toBe(7.17);
  });
  it("matches the EDD's 2027 examples E and F", () => {
    expect(californiaIncomeTax(2027, 24, 2400, married4)).toBe(2.52);
    expect(californiaIncomeTax(2027, 12, 4750, married4)).toBe(3.93);
  });
  it("withholds nothing under the low income exemption, except the extra amount", () => {
    expect(californiaIncomeTax(2026, 26, 700, w4())).toBe(0);
    expect(californiaIncomeTax(2026, 26, 700, w4({ regionExtra: 5 }))).toBe(5);
  });
  it("uses the state filing status and estimated deduction allowances", () => {
    // Federal married, California single: 52,000 − 1,000 − 5,706 = 45,294 → 1,124.21 + 6.6 % × 3,842 = 1,377.78, less 168.30
    const tax = californiaIncomeTax(2026, 26, 2000, w4({ filingStatus: "MARRIED_JOINTLY", regionFilingStatus: "SINGLE", regionAllowances: 1, regionDeductionAllowances: 1 }));
    expect(tax).toBe(46.52);
  });
});

describe("calculateTaxes", () => {
  it("figures Social Security, Medicare and FUTA on both sides", () => {
    const r = calculateTaxes(input({}));
    expect(amountOf(r.lines, "SS")).toBe(124);
    expect(amountOf(r.lines, "SS_ER")).toBe(124);
    expect(amountOf(r.lines, "MED")).toBe(29);
    expect(amountOf(r.lines, "MED_ER")).toBe(29);
    expect(amountOf(r.lines, "FUTA")).toBe(12);
    expect(amountOf(r.lines, "MED_ADD")).toBeUndefined();
    expect(r.taxYear).toBe(2026);
    expect(r.outdated).toBe(false);
  });
  it("stops Social Security and FUTA at the year's wage bases", () => {
    const r = calculateTaxes(input({ ytdBases: { SS: 184000, FUTA: 7000 } }));
    expect(amountOf(r.lines, "SS")).toBe(31); // 500 × 6.2 %
    expect(r.lines.find((l) => l.category === "SS")?.base).toBe(500);
    expect(amountOf(r.lines, "FUTA")).toBe(0);
  });
  it("adds the 0.9 % Medicare on wages over $200,000", () => {
    const r = calculateTaxes(input({ ytdBases: { MED: 199000 } }));
    expect(amountOf(r.lines, "MED_ADD")).toBe(9); // 1,000 × 0.9 %
  });
  it("adds California income tax, SDI and ETT for CA employees", () => {
    const r = calculateTaxes(input({ region: "CA" }));
    expect(amountOf(r.lines, "CA_SDI")).toBe(26); // 1.3 %
    expect(amountOf(r.lines, "CA_ETT")).toBe(2); // 0.1 %
    expect(amountOf(r.lines, "CA_PIT")).toBeGreaterThan(0);
  });
  it("uses the supplemental rates in correction runs", () => {
    const r = calculateTaxes(input({ region: "CA", supplemental: true, wages: { income: 1000, social: 1000 } }));
    expect(amountOf(r.lines, "FIT")).toBe(220);
    expect(amountOf(r.lines, "CA_PIT")).toBe(66);
  });
  it("never takes wages back in a regular run, only in a correction", () => {
    const wages = { income: -50, social: -50 };
    expect(calculateTaxes(input({ region: "CA", wages })).lines.every((l) => l.amount === 0)).toBe(true);
    expect(amountOf(calculateTaxes(input({ wages, supplemental: true, ytdBases: { SS: 1000 } })).lines, "SS")).toBe(-3.1);
  });
  it("uses the latest tables before a year without figures, and says so", () => {
    const r = calculateTaxes(input({ year: 2028 }));
    expect(r.taxYear).toBe(2027);
    expect(r.outdated).toBe(true);
  });
  it("applies workspace rules: income brackets and capped contributions", () => {
    const rules = [
      { id: "it", name: "Tunisia income tax", country: "TN", region: null, kind: "INCOME_TAX" as const, year: null, rate: null, wageCap: null, brackets: [{ over: 0, rate: 0 }, { over: 10000, rate: 20 }], standardDeduction: 2000, allowanceCredit: 0 },
      { id: "ss", name: "Social fund", country: "TN", region: null, kind: "EMPLOYEE_CONTRIBUTION" as const, year: null, rate: 9.18, wageCap: 2100, brackets: [], standardDeduction: 0, allowanceCredit: 0 },
      { id: "er", name: "Employer fund", country: "TN", region: null, kind: "EMPLOYER_CONTRIBUTION" as const, year: 2025, rate: 16.57, wageCap: null, brackets: [], standardDeduction: 0, allowanceCredit: 0 },
    ];
    const r = calculateTaxes(input({ country: "TN", periods: 12, wages: { income: 1500, social: 1500 }, ytdBases: { "RULE:ss": 1000 }, rules }));
    // (18,000 − 2,000) = 16,000 → 20 % × 6,000 = 1,200 → ÷ 12
    expect(amountOf(r.lines, "RULE:it")).toBe(100);
    expect(amountOf(r.lines, "RULE:ss")).toBe(100.98); // 1,100 left under the cap × 9.18 %
    expect(amountOf(r.lines, "RULE:er")).toBeUndefined(); // 2025 only
    expect(amountOf(r.lines, "FIT")).toBeUndefined();
    expect(r.taxYear).toBeNull();
  });
  it("lets a workspace income rule replace California's built-in one", () => {
    const rules = [{ id: "ca", name: "CA flat", country: "US", region: "CA", kind: "INCOME_TAX" as const, year: null, rate: null, wageCap: null, brackets: [{ over: 0, rate: 5 }], standardDeduction: 0, allowanceCredit: 0 }];
    const r = calculateTaxes(input({ region: "CA", rules }));
    expect(amountOf(r.lines, "CA_PIT")).toBeUndefined();
    expect(amountOf(r.lines, "RULE:ca")).toBe(100);
  });
});

describe("wages, totals and bases", () => {
  const l = (kind: PayslipLine["kind"], amount: number, v: Partial<PayslipLine> = {}): PayslipLine => ({ kind, category: null, label: null, amount, typeId: null, pretax: "NONE", taxable: true, hours: null, rate: null, percent: null, recurringId: null, expenseId: null, auto: false, base: null, ...v });
  it("takes pre-tax deductions out of the right wages", () => {
    const lines = [l("EARNING", 3000), l("EARNING", 200, { taxable: false }), l("DEDUCTION", 150, { pretax: "INCOME" }), l("DEDUCTION", 100, { pretax: "ALL" }), l("DEDUCTION", 50)];
    expect(wagesOf(lines)).toEqual({ income: 2750, social: 2900 });
  });
  it("keeps employer taxes out of the net and counts bases once", () => {
    const lines = [l("EARNING", 1000), l("TAX", 100, { category: "FIT", base: 1000 }), l("TAX", 62, { category: "SS", base: 1000 }), l("EMPLOYER", 62, { category: "SS_ER", base: 1000 }), l("DEDUCTION", 50)];
    expect(totalsOf(lines)).toEqual({ gross: 1000, taxes: 162, deductions: 50, net: 788, employerTaxes: 62 });
    expect(basesOf(lines)).toEqual({ FIT: 1000, SS: 1000 });
  });
  it("progressive brackets", () => {
    expect(progressive([{ over: 0, rate: 10 }, { over: 100, rate: 20 }], 150)).toBe(20);
  });
});
