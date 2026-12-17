/** A CSV cell: quoted, and protected against spreadsheet formulas. */
export function cell(value: string | number): string {
  // A number is only a number, also when negative.
  if (typeof value === "number") return String(value);
  const text = value;
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** English names for the CSV files (the screens translate categories and tax codes). */
const CSV_NAMES: Record<string, string> = {
  REGULAR: "Regular pay", OVERTIME: "Overtime", BONUS: "Bonus", COMMISSION: "Commission", INCENTIVE: "Incentive", ALLOWANCE: "Allowance", HOLIDAY: "Holiday pay",
  PAID_LEAVE: "Paid time off", REIMBURSEMENT: "Reimbursement", OTHER: "Other", HEALTH_INSURANCE: "Health insurance", RETIREMENT_PRETAX: "Retirement (pre-tax)",
  RETIREMENT_POSTTAX: "Retirement (after tax)", ADVANCE_REPAYMENT: "Advance repayment", GARNISHMENT: "Garnishment", FIT: "Federal income tax", SS: "Social Security",
  MED: "Medicare", MED_ADD: "Additional Medicare", SS_ER: "Social Security (employer)", MED_ER: "Medicare (employer)", FUTA: "FUTA", CA_PIT: "California income tax",
  CA_SDI: "California SDI", CA_ETT: "California ETT",
};
/** A pay line's name in a CSV file. */
export const nameOf = (l: { category: string | null; label: string | null }) => l.label ?? (l.category ? (CSV_NAMES[l.category] ?? l.category) : "");

/** A CSV file: the mark at the start tells spreadsheets it is UTF-8. */
export const csvFile = (rows: Array<Array<string | number>>) => `\ufeff${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
