import { Injectable, Logger } from "@nestjs/common";
import { paystubNumber, type PaperSize, type PayslipDetail } from "@kouland/contracts";
import type { AuthUser } from "../auth/auth-user";
import { notFound } from "../common/prisma-errors";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";
import { decimal, hasPayroll, round2 } from "./hr-common";
import { HrSettingsService } from "./hr-settings.service";
import { addToYtd, emptyYtd, linesOf, yearOf, ytdKey, ytdOf } from "./payroll-ytd";
import { renderPaystub, type StubData, type StubRow, type StubTotals } from "./paystub-pdf";
import type { StubLocale } from "./paystub-words";

const TOTALS = { gross: true, taxes: true, deductions: true, net: true, employerTaxes: true } as const;
type TotalsRow = Record<keyof typeof TOTALS, Parameters<typeof decimal>[0]>;
const totals = (row: TotalsRow): StubTotals => ({ gross: decimal(row.gross), taxes: decimal(row.taxes), deductions: decimal(row.deductions), net: decimal(row.net), employerTaxes: decimal(row.employerTaxes) });

/**
 * Paystub PDFs. Made once when a pay run is finalized and kept as they are: later changes to the employee, the company
 * or the tax rules never alter one. A correction run's paystub has the number of the one it corrects and the next
 * version. Runs finalized before paystubs existed get theirs the first time someone opens it.
 */
@Injectable()
export class PaystubsService {
  private readonly logger = new Logger(PaystubsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HrSettingsService,
  ) {}

  /** The employer as printed. The Kouland logo is the main workspace's; other workspaces show their own name. */
  async company(): Promise<PayslipDetail["company"]> {
    const [workspace, settings] = await Promise.all([
      this.prisma.workspace.findUniqueOrThrow({ where: { id: currentWorkspaceId() }, select: { name: true, legalName: true, isPrimary: true } }),
      this.settings.get(),
    ]);
    return { name: workspace.legalName ?? workspace.name, address: settings.companyAddress, phone: settings.companyPhone, taxId: settings.companyTaxId, showLogo: workspace.isPrimary };
  }

  /** The paystubs of a run just finalized. A failure never undoes the run: the PDF is made when first opened. */
  async createForRun(payRunId: string): Promise<void> {
    const slips = await this.prisma.payslip.findMany({ where: { payRunId, paystub: null }, orderBy: { employee: { employeeSeq: "asc" } }, select: { id: true } });
    for (const slip of slips) {
      try {
        await this.ensure(slip.id);
      } catch (error) {
        this.logger.error(`Paystub of payslip ${slip.id} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /** The PDF, for Payroll or for the employee it belongs to. */
  async file(user: AuthUser, payslipId: string, size: PaperSize): Promise<{ fileName: string; mimeType: string; data: Buffer }> {
    const slip = await this.prisma.payslip.findUnique({ where: { id: payslipId }, select: { payRun: { select: { status: true, payDate: true } }, employee: { select: { userId: true } } } });
    if (!slip || slip.payRun.status !== "FINALIZED" || (slip.employee.userId !== user.id && !hasPayroll(user, "VIEW"))) throw notFound("Paystub");
    await this.ensure(payslipId);
    const row = await this.prisma.paystub.findUniqueOrThrow({ where: { payslipId }, select: { seq: true, version: true, letter: size === "letter", a4: size === "a4" } });
    const data = (size === "a4" ? row.a4 : row.letter) as Uint8Array;
    return { fileName: `${paystubNumber(row.seq)}${row.version > 1 ? `-v${row.version}` : ""}-${slip.payRun.payDate}.pdf`, mimeType: "application/pdf", data: Buffer.from(data) };
  }

  private async ensure(payslipId: string): Promise<void> {
    if (await this.prisma.paystub.count({ where: { payslipId } })) return;
    const slip = await this.prisma.payslip.findUniqueOrThrow({ where: { id: payslipId }, select: { employeeId: true, payRun: { select: { correctsId: true } } } });
    const original = slip.payRun.correctsId
      ? await this.prisma.payslip.findUnique({ where: { payRunId_employeeId: { payRunId: slip.payRun.correctsId, employeeId: slip.employeeId } }, select: { id: true } })
      : null;
    // The corrected paystub comes first, so it has the number and version 1.
    if (original) await this.ensure(original.id);
    const workspaceId = currentWorkspaceId();
    await this.prisma.$transaction(
      async (tx) => {
        // One number at a time per workspace.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`paystub:${workspaceId}`}))`;
        if (await tx.paystub.count({ where: { payslipId } })) return;
        let seq: number;
        let version = 1;
        if (original) {
          seq = (await tx.paystub.findUniqueOrThrow({ where: { payslipId: original.id }, select: { seq: true } })).seq;
          version = ((await tx.paystub.aggregate({ where: { seq }, _max: { version: true } }))._max.version ?? 0) + 1;
        } else seq = ((await tx.paystub.aggregate({ _max: { seq: true } }))._max.seq ?? 0) + 1;
        const data = await this.data(payslipId, seq, version);
        const [letter, a4] = await Promise.all([renderPaystub(data, "letter"), renderPaystub(data, "a4")]);
        await tx.paystub.create({ data: { workspaceId, payslipId, seq, version, locale: data.locale, letter: new Uint8Array(letter), a4: new Uint8Array(a4) } });
      },
      { timeout: 30_000, maxWait: 30_000 },
    );
  }

  private async data(payslipId: string, seq: number, version: number): Promise<StubData> {
    const row = await this.prisma.payslip.findUniqueOrThrow({
      where: { id: payslipId },
      select: {
        ...TOTALS,
        hours: true,
        lines: true,
        jobTitle: true,
        payType: true,
        payRate: true,
        payRun: { select: { id: true, periodStart: true, periodEnd: true, payDate: true, payFrequency: true } },
        employee: {
          select: {
            id: true, firstName: true, middleName: true, lastName: true, employeeNumber: true, currency: true, taxCountry: true,
            addressLine: true, city: true, state: true, postalCode: true, country: true,
            department: { select: { name: true } },
            user: { select: { locale: true } },
            payDetails: { select: { paymentMethod: true, bankLast4: true, filingStatus: true } },
          },
        },
      },
    });
    const { employee: e, payRun } = row;
    const year = yearOf(payRun.payDate);
    const lines = linesOf(row.lines);
    const acc = (await ytdOf(this.prisma, [e.id], year, payRun.id, payRun.payDate)).get(e.id) ?? emptyYtd();
    addToYtd(acc, { ...totals(row), lines, bases: {} });

    // Each year-to-date figure is printed once, on the first line it covers; then the ones with nothing this time.
    const shown = new Set<string>();
    const rows: StubRow[] = lines.map((l) => {
      const key = ytdKey(l);
      const ytd = shown.has(key) ? null : (acc.lines.get(key)?.amount ?? null);
      shown.add(key);
      return { kind: l.kind, category: l.category, label: l.label, hours: l.hours, rate: l.rate, percent: l.percent, amount: l.amount, ytd };
    });
    for (const [key, l] of acc.lines) if (!shown.has(key) && l.amount !== 0) rows.push({ kind: l.kind, category: l.category, label: l.label, hours: null, rate: null, percent: null, amount: null, ytd: l.amount });

    let correction: StubData["correction"] = null;
    if (version > 1) {
      const earlier = await this.prisma.payslip.findMany({ where: { employeeId: e.id, paystub: { seq, version: { lt: version } } }, select: TOTALS });
      const previous: StubTotals = { gross: 0, taxes: 0, deductions: 0, net: 0, employerTaxes: 0 };
      for (const p of earlier.map(totals)) for (const k of Object.keys(previous) as Array<keyof StubTotals>) previous[k] = round2(previous[k] + p[k]);
      correction = { previous };
    }
    const locale = (["en", "fr", "es"] as const).find((l) => l === e.user?.locale) ?? ("en" satisfies StubLocale);
    const cityLine = [[e.city, e.state].filter(Boolean).join(", "), e.postalCode].filter(Boolean).join(" ");
    return {
      locale,
      currency: e.currency,
      number: paystubNumber(seq),
      version,
      company: await this.company(),
      employee: {
        name: [e.firstName, e.middleName, e.lastName].filter(Boolean).join(" "),
        number: e.employeeNumber,
        jobTitle: row.jobTitle,
        department: e.department?.name ?? null,
        // The country only when there is an address to go with it.
        address: e.addressLine || cityLine ? [e.addressLine, cityLine, e.country].filter((l): l is string => Boolean(l)) : [],
      },
      pay: {
        type: row.payType,
        rate: decimal(row.payRate),
        frequency: payRun.payFrequency,
        method: e.payDetails?.paymentMethod ?? null,
        accountLast4: e.payDetails?.bankLast4 ?? null,
        filingStatus: e.taxCountry === "US" ? (e.payDetails?.filingStatus ?? "SINGLE") : null,
        hours: row.hours === null ? null : decimal(row.hours),
      },
      period: { start: payRun.periodStart, end: payRun.periodEnd, payDate: payRun.payDate },
      year,
      rows,
      totals: totals(row),
      ytd: { gross: round2(acc.gross), taxes: round2(acc.taxes), deductions: round2(acc.deductions), net: round2(acc.net), employerTaxes: round2(acc.employerTaxes) },
      correction,
    };
  }
}
