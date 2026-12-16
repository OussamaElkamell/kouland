import { payslipLineSchema, type PayslipLine, type Ytd } from "@kouland/contracts";
import type { PrismaService } from "../prisma/prisma.service";
import { decimal, round2 } from "./hr-common";

// Payslip lines as stored, and year-to-date sums over finalized pay runs.

/** Lines as stored; older payslips (typed in before stage 4) get the defaults of the newer fields. */
export function linesOf(raw: unknown): PayslipLine[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((l) => payslipLineSchema.parse(l));
}

/** The year of a pay date ("2026-12-31" → 2026): taxes and year-to-date follow the pay date. */
export const yearOf = (date: string) => Number(date.slice(0, 4));

/** Year-to-date sums of one employee. */
export type YtdAcc = { gross: number; taxes: number; deductions: number; net: number; employerTaxes: number; lines: Map<string, Ytd["lines"][number]>; bases: Record<string, number> };
export const emptyYtd = (): YtdAcc => ({ gross: 0, taxes: 0, deductions: 0, net: 0, employerTaxes: 0, lines: new Map(), bases: {} });
/** Lines summed together over the year: the same category, with the company's own named types apart. */
export const ytdKey = (l: Pick<PayslipLine, "kind" | "category" | "typeId" | "label">) => `${l.kind}|${l.category ?? ""}|${l.category && !(l.typeId && l.label) ? "" : `${l.typeId ?? ""}|${l.label ?? ""}`}`;

export function addToYtd(acc: YtdAcc, p: { gross: number; taxes: number; deductions: number; net: number; employerTaxes: number; lines: PayslipLine[]; bases: Record<string, number> }) {
  acc.gross += p.gross;
  acc.taxes += p.taxes;
  acc.deductions += p.deductions;
  acc.net += p.net;
  acc.employerTaxes += p.employerTaxes;
  for (const l of p.lines) {
    const key = ytdKey(l);
    const row = acc.lines.get(key) ?? { kind: l.kind, category: l.category, label: l.label, amount: 0 };
    row.amount = round2(row.amount + l.amount);
    // Differently worded lines of one category (reimbursements, overtime and double time) go by the category's name.
    if (row.label !== l.label) row.label = null;
    acc.lines.set(key, row);
  }
  for (const [code, base] of Object.entries(p.bases)) acc.bases[code] = round2((acc.bases[code] ?? 0) + base);
}
export const ytdOut = (year: number, acc: YtdAcc): Ytd => ({
  year,
  gross: round2(acc.gross),
  taxes: round2(acc.taxes),
  deductions: round2(acc.deductions),
  net: round2(acc.net),
  employerTaxes: round2(acc.employerTaxes),
  lines: [...acc.lines.values()].filter((l) => l.amount !== 0),
});

/** Finalized payslips of these employees paid in `year`, apart from `exceptRunId`, up to `upTo` (pay date) if given. */
export async function ytdOf(prisma: PrismaService, employeeIds: string[], year: number, exceptRunId?: string, upTo?: string): Promise<Map<string, YtdAcc>> {
  const rows = await prisma.payslip.findMany({
    where: {
      employeeId: { in: employeeIds },
      payRun: { status: "FINALIZED", payDate: { gte: `${year}-01-01`, lte: upTo ?? `${year}-12-31` }, ...(exceptRunId ? { id: { not: exceptRunId } } : {}) },
    },
    select: { employeeId: true, lines: true, gross: true, taxes: true, deductions: true, net: true, employerTaxes: true, bases: true },
  });
  const out = new Map<string, YtdAcc>();
  for (const r of rows) {
    const acc = out.get(r.employeeId) ?? emptyYtd();
    addToYtd(acc, { gross: decimal(r.gross), taxes: decimal(r.taxes), deductions: decimal(r.deductions), net: decimal(r.net), employerTaxes: decimal(r.employerTaxes), lines: linesOf(r.lines), bases: (r.bases as Record<string, number>) ?? {} });
    out.set(r.employeeId, acc);
  }
  return out;
}
