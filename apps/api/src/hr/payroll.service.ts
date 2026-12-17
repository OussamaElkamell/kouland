import { ForbiddenException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  PERIODS_PER_YEAR,
  paystubNumber,
  type correctionRunInputSchema,
  type PayRunDetail,
  type payRunInputSchema,
  type PayRunSummary,
  type Payslip,
  type PayslipDetail,
  type payslipInputSchema,
  type PayslipLine,
  type Ytd,
} from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { notFound } from "../common/prisma-errors";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";
import { csvFile, nameOf } from "./csv";
import { HrAlertsService } from "./hr-alerts.service";
import { HrAuditService, type AuditAction } from "./hr-audit.service";
import { bad, decimal, employeeRef, hasPayroll } from "./hr-common";
import { PayItemsService } from "./pay-items.service";
import { basesOf, calculateTaxes, DEFAULT_W4, round2, totalsOf, wagesOf, type OwnTaxRule, type W4 } from "./payroll-tax";
import { addToYtd, emptyYtd, linesOf, yearOf, ytdOf, ytdOut } from "./payroll-ytd";
import { PaystubsService } from "./paystubs.service";
import { ReimbursementsService } from "./reimbursements.service";
import { TimesheetsService } from "./timesheets.service";

const PAYSLIP_SELECT = {
  id: true,
  hours: true,
  lines: true,
  gross: true,
  taxes: true,
  deductions: true,
  net: true,
  employerTaxes: true,
  bases: true,
  taxYear: true,
  taxTablesOutdated: true,
  jobTitle: true,
  payType: true,
  payRate: true,
  paystub: { select: { seq: true, version: true } },
  payRun: { select: { id: true, periodStart: true, periodEnd: true, payDate: true, status: true, payFrequency: true, kind: true } },
  employee: { select: { id: true, firstName: true, lastName: true, currency: true, userId: true, overtimeExempt: true } },
} satisfies Prisma.PayslipSelect;

type PayslipRow = Prisma.PayslipGetPayload<{ select: typeof PAYSLIP_SELECT }>;
type Hours = Awaited<ReturnType<TimesheetsService["approvedHours"]>> extends Map<string, infer H> ? H : never;

/** Who the taxes are figured for: their place and Form W-4 (or the defaults when none is saved). */
const TAX_EMPLOYEE_SELECT = {
  id: true,
  taxCountry: true,
  taxRegion: true,
  payDetails: {
    select: {
      filingStatus: true,
      multipleJobs: true,
      dependentsAmount: true,
      otherIncome: true,
      deductionsAmount: true,
      extraWithholding: true,
      exempt: true,
      regionFilingStatus: true,
      regionAllowances: true,
      regionDeductionAllowances: true,
      regionExtra: true,
    },
  },
} satisfies Prisma.EmployeeSelect;
type TaxEmployee = Prisma.EmployeeGetPayload<{ select: typeof TAX_EMPLOYEE_SELECT }>;

function w4Of(e: TaxEmployee): W4 {
  const d = e.payDetails;
  if (!d) return DEFAULT_W4;
  return {
    filingStatus: d.filingStatus,
    multipleJobs: d.multipleJobs,
    dependentsAmount: decimal(d.dependentsAmount),
    otherIncome: decimal(d.otherIncome),
    deductionsAmount: decimal(d.deductionsAmount),
    extraWithholding: decimal(d.extraWithholding),
    exempt: d.exempt,
    regionFilingStatus: d.regionFilingStatus,
    regionAllowances: d.regionAllowances,
    regionDeductionAllowances: d.regionDeductionAllowances,
    regionExtra: decimal(d.regionExtra),
  };
}

/** Hours from approved timesheets matter for people paid by the hour or paid overtime. */
const usesTimesheets = (row: { payType: string; employee: { overtimeExempt: boolean } }) => row.payType === "HOURLY" || !row.employee.overtimeExempt;

const earning = (category: string, amount: number, v: Partial<PayslipLine> = {}): PayslipLine => ({
  kind: "EARNING",
  category,
  label: null,
  amount: round2(amount),
  typeId: null,
  pretax: "NONE",
  taxable: category !== "REIMBURSEMENT",
  hours: null,
  rate: null,
  percent: null,
  recurringId: null,
  expenseId: null,
  auto: true,
  base: null,
  ...v,
});

function toPayslip(row: PayslipRow, extra: { hours?: Hours; ytd?: Ytd | null } = {}): Payslip {
  const { payFrequency, ...payRun } = row.payRun;
  return {
    id: row.id,
    payRun,
    employee: employeeRef(row.employee),
    jobTitle: row.jobTitle,
    payType: row.payType,
    payRate: decimal(row.payRate),
    payFrequency,
    hours: row.hours === null ? null : decimal(row.hours),
    timesheet:
      extra.hours && usesTimesheets(row)
        ? { approved: extra.hours.approved, expected: extra.hours.expected, regularHours: extra.hours.regularHours, leaveHours: extra.hours.leaveHours, overtimeHours: extra.hours.overtimeHours, doubleHours: extra.hours.doubleHours }
        : null,
    lines: linesOf(row.lines),
    gross: decimal(row.gross),
    taxes: decimal(row.taxes),
    deductions: decimal(row.deductions),
    net: decimal(row.net),
    employerTaxes: decimal(row.employerTaxes),
    currency: row.employee.currency,
    taxYear: row.taxYear,
    taxTablesOutdated: row.taxTablesOutdated,
    document: row.paystub ? { number: paystubNumber(row.paystub.seq), version: row.paystub.version } : null,
    ytd: extra.ytd ?? null,
  };
}

type RunContext = { id: string; payDate: string; payFrequency: keyof typeof PERIODS_PER_YEAR; kind: "REGULAR" | "CORRECTION" };

/**
 * The payroll engine. A regular run is created for a pay period: each active employee paid at that frequency gets a
 * payslip with their salary or approved hours, their recurring earnings and deductions, and the taxes (federal,
 * Social Security, Medicare, FUTA, California and the workspace's own rules). Payroll edit adjusts it; someone else
 * with Payroll manage approves it (administrators may approve their own); then it is finalized and locked. Mistakes
 * in a finalized run are fixed with a correction run holding only the difference.
 */
@Injectable()
export class PayrollService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly timesheets: TimesheetsService,
    private readonly payItems: PayItemsService,
    private readonly paystubs: PaystubsService,
    private readonly reimbursements: ReimbursementsService,
    private readonly alerts: HrAlertsService,
    private readonly audit: HrAuditService,
  ) {}

  /** A new run waits for someone else's approval: tell them, and keep it in the audit log. */
  private async announce(user: AuthUser, run: { id: string; periodStart: string; periodEnd: string }, kind: "REGULAR" | "CORRECTION"): Promise<void> {
    await this.logRun(user, "payrun.created", run, { kind });
    await this.alerts.payRun(user, run, "PREPARED");
  }

  private logRun(user: AuthUser, action: AuditAction, run: { id: string; periodStart: string; periodEnd: string }, details: Record<string, unknown> = {}): Promise<void> {
    return this.audit.log(user, action, { details: { payRunId: run.id, from: run.periodStart, to: run.periodEnd, ...details } });
  }

  /** Newest first. With `filter` (the dashboard): only those employees' payslips, and runs paid up to a date. */
  async list(filter?: { employee: Prisma.EmployeeWhereInput; paidUpTo?: string }): Promise<PayRunSummary[]> {
    const payslips = filter ? { employee: filter.employee } : {};
    const runs = await this.prisma.payRun.findMany({
      orderBy: [{ payDate: "desc" }, { createdAt: "desc" }],
      take: 100,
      where: filter ? { payslips: { some: payslips }, ...(filter.paidUpTo ? { payDate: { lte: filter.paidUpTo } } : {}) } : {},
      include: { payslips: { where: payslips, select: { gross: true, net: true } }, corrects: { select: { id: true, periodStart: true, periodEnd: true, payDate: true } } },
    });
    return runs.map((run) => ({
      id: run.id,
      periodStart: run.periodStart,
      periodEnd: run.periodEnd,
      payDate: run.payDate,
      payFrequency: run.payFrequency,
      status: run.status,
      kind: run.kind,
      corrects: run.corrects,
      employeeCount: run.payslips.length,
      totalGross: round2(run.payslips.reduce((s, p) => s + decimal(p.gross), 0)),
      totalNet: round2(run.payslips.reduce((s, p) => s + decimal(p.net), 0)),
      createdAt: run.createdAt.toISOString(),
    }));
  }

  // ---- Year to date ----

  /** GET /hr/employees/:id/ytd and My HR: the year's finalized pay. */
  async ytd(employeeId: string, year: number): Promise<Ytd> {
    return ytdOut(year, (await ytdOf(this.prisma, [employeeId], year)).get(employeeId) ?? emptyYtd());
  }

  // ---- Calculation ----

  /**
   * Recalculates a payslip's figures: hourly regular pay from the hours, percentage items from the taxable gross, then
   * all taxes. Taxes overridden by hand (auto false) keep their amount.
   */
  private calculate(run: RunContext, employee: TaxEmployee, lines: PayslipLine[], ytdBases: Record<string, number>, rules: OwnTaxRule[]) {
    const kept = lines.filter((l) => l.kind === "EARNING" || l.kind === "DEDUCTION");
    const overrides = lines.filter((l) => (l.kind === "TAX" || l.kind === "EMPLOYER") && !l.auto);
    const taxableGross = kept.filter((l) => l.kind === "EARNING" && l.taxable).reduce((s, l) => s + l.amount, 0);
    const withPercent = kept.map((l) => (l.percent !== null ? { ...l, amount: round2((Math.max(0, taxableGross) * l.percent) / 100) } : l));
    const result = calculateTaxes({
      year: yearOf(run.payDate),
      periods: PERIODS_PER_YEAR[run.payFrequency],
      supplemental: run.kind === "CORRECTION",
      country: employee.taxCountry,
      region: employee.taxRegion,
      w4: w4Of(employee),
      wages: wagesOf(withPercent),
      ytdBases,
      rules,
    });
    const taxes = result.lines
      .map((t) => {
        const o = overrides.find((x) => x.category === t.category);
        return o ? { ...t, amount: o.amount, auto: false } : t;
      })
      .filter((t) => t.amount !== 0 || !t.auto || (t.kind === "TAX" && t.category === "FIT"));
    // Overrides of taxes that no longer apply are dropped.
    const all = [...withPercent, ...taxes];
    return { lines: all, ...totalsOf(all), bases: basesOf(all), taxYear: result.taxYear, taxTablesOutdated: result.outdated };
  }

  /** Earnings from salary or approved hours, and the recurring items, for a regular run. */
  private async regularLines(employees: Array<{ id: string; payType: "SALARY" | "HOURLY"; payRate: Prisma.Decimal; payFrequency: keyof typeof PERIODS_PER_YEAR; overtimeExempt: boolean }>, periodStart: string, periodEnd: string, frequency: keyof typeof PERIODS_PER_YEAR, runId: string) {
    const periods = PERIODS_PER_YEAR[frequency];
    const approved = await this.timesheets.approvedHours(employees, periodStart, periodEnd);
    const recurring = await this.payItems.forRun(
      employees.map((e) => e.id),
      periodStart,
      periodEnd,
    );
    const expenses = await this.reimbursements.toPay(employees.map((e) => e.id), runId);
    const out = new Map<string, { lines: PayslipLine[]; hours: number | null }>();
    for (const e of employees) {
      const rate = decimal(e.payRate);
      const h = approved.get(e.id)!;
      // Salaried: the period's share of the annual salary, with overtime at the hourly equivalent (2,080 hours a year)
      // when not exempt. Hourly: the approved hours (0 until timesheets are approved).
      const hourly = e.payType === "HOURLY" ? rate : rate / 2080;
      const lines: PayslipLine[] = [
        e.payType === "SALARY" ? earning("REGULAR", rate / periods) : earning("REGULAR", h.regularHours * rate, { hours: h.regularHours, rate }),
      ];
      if (e.payType === "HOURLY" && h.leaveHours > 0) lines.push(earning("PAID_LEAVE", h.leaveHours * rate, { hours: h.leaveHours, rate }));
      if (!e.overtimeExempt || e.payType === "HOURLY") {
        if (h.overtimeHours > 0) lines.push(earning("OVERTIME", h.overtimeHours * hourly * h.overtimeRate, { hours: h.overtimeHours, rate: round2(hourly * h.overtimeRate) }));
        if (h.doubleHours > 0) lines.push(earning("OVERTIME", h.doubleHours * hourly * h.doubleRate, { label: "×2", hours: h.doubleHours, rate: round2(hourly * h.doubleRate) }));
      }
      for (const item of recurring.filter((r) => r.employeeId === e.id)) {
        const amount = item.amount !== null ? (item.left === null ? item.amount : Math.min(item.amount, item.left)) : 0;
        lines.push({
          kind: item.type.kind,
          category: item.type.category,
          label: item.type.name,
          amount: round2(amount),
          typeId: item.type.id,
          pretax: item.type.pretax,
          taxable: item.type.taxable,
          hours: null,
          rate: null,
          percent: item.percent,
          recurringId: item.id,
          expenseId: null,
          auto: true,
          base: null,
        });
      }
      for (const x of expenses.filter((r) => r.employeeId === e.id)) lines.push(earning("REIMBURSEMENT", x.amount, { label: x.description.slice(0, 80), expenseId: x.id }));
      out.set(e.id, { lines, hours: e.payType === "HOURLY" ? h.regularHours : null });
    }
    return out;
  }

  private async taxEmployees(ids: string[]): Promise<Map<string, TaxEmployee>> {
    const rows = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: TAX_EMPLOYEE_SELECT });
    return new Map(rows.map((r) => [r.id, r]));
  }

  private prepared(user: AuthUser) {
    return { preparedById: user.id, preparedByName: user.name };
  }

  // ---- Runs ----

  async get(user: AuthUser, id: string): Promise<PayRunDetail> {
    const run = await this.prisma.payRun.findUnique({
      where: { id },
      include: {
        payslips: { select: PAYSLIP_SELECT, orderBy: { employee: { firstName: "asc" } } },
        corrects: { select: { id: true, periodStart: true, periodEnd: true, payDate: true } },
        corrections: { select: { id: true, payDate: true, status: true }, orderBy: { createdAt: "asc" } },
      },
    });
    if (!run) throw notFound("Pay run");
    const employeeIds = run.payslips.map((p) => p.employee.id);
    const hours = run.kind === "REGULAR" ? await this.timesheets.approvedHours(employeeIds.map((eid) => ({ id: eid, payFrequency: run.payFrequency })), run.periodStart, run.periodEnd) : new Map<string, Hours>();
    const year = yearOf(run.payDate);
    const prior = await ytdOf(this.prisma, employeeIds, year, run.id, run.payDate);
    const payslips = run.payslips.map((row) => {
      const acc = prior.get(row.employee.id) ?? emptyYtd();
      const p = toPayslip(row, { hours: hours.get(row.employee.id) });
      addToYtd(acc, { ...p, bases: {} });
      return { ...p, ytd: ytdOut(year, acc) };
    });
    const sum = (f: (p: Payslip) => number) => round2(payslips.reduce((s, p) => s + f(p), 0));
    const sameMaker = run.preparedById === user.id && user.role !== "ADMIN";
    return {
      id: run.id,
      periodStart: run.periodStart,
      periodEnd: run.periodEnd,
      payDate: run.payDate,
      payFrequency: run.payFrequency,
      status: run.status,
      kind: run.kind,
      corrects: run.corrects,
      notes: run.notes,
      preparedBy: run.preparedByName,
      approvedAt: run.approvedAt?.toISOString() ?? null,
      approvedBy: run.approvedByName,
      returnedReason: run.returnedReason,
      finalizedAt: run.finalizedAt?.toISOString() ?? null,
      createdAt: run.createdAt.toISOString(),
      corrections: run.corrections,
      canEdit: run.status === "DRAFT" && hasPayroll(user, "EDIT"),
      canApprove: run.status === "DRAFT" && hasPayroll(user, "MANAGE") && !sameMaker,
      approveBlocked: run.status === "DRAFT" && hasPayroll(user, "MANAGE") && sameMaker ? "SAME_PERSON" : null,
      canFinalize: run.status === "APPROVED" && hasPayroll(user, "MANAGE"),
      employeeCount: payslips.length,
      totalGross: sum((p) => p.gross),
      totalTaxes: sum((p) => p.taxes),
      totalDeductions: sum((p) => p.deductions),
      totalEmployerTaxes: sum((p) => p.employerTaxes),
      totalNet: sum((p) => p.net),
      payslips,
    };
  }

  async create(user: AuthUser, input: z.output<typeof payRunInputSchema>): Promise<PayRunDetail> {
    const employees = await this.prisma.employee.findMany({
      where: { status: { not: "TERMINATED" }, payFrequency: input.payFrequency, startDate: { lte: input.periodEnd } },
      select: { id: true, jobTitle: true, payType: true, payRate: true, payFrequency: true, overtimeExempt: true },
    });
    if (employees.length === 0) throw bad("payFrequency", "No active employee is paid at this frequency.", "empty");
    const run = await this.prisma.payRun.create({
      data: { workspaceId: currentWorkspaceId(), periodStart: input.periodStart, periodEnd: input.periodEnd, payDate: input.payDate, payFrequency: input.payFrequency, notes: input.notes, createdById: user.id, ...this.prepared(user) },
      select: { id: true },
    });
    const ctx: RunContext = { id: run.id, payDate: input.payDate, payFrequency: input.payFrequency, kind: "REGULAR" };
    const built = await this.regularLines(employees, input.periodStart, input.periodEnd, input.payFrequency, run.id);
    const taxEmployees = await this.taxEmployees(employees.map((e) => e.id));
    const ytd = await ytdOf(this.prisma, employees.map((e) => e.id), yearOf(input.payDate), run.id);
    const rules = await this.payItems.activeRules();
    await this.prisma.payslip.createMany({
      data: employees.map((e) => {
        const b = built.get(e.id)!;
        const c = this.calculate(ctx, taxEmployees.get(e.id)!, b.lines, ytd.get(e.id)?.bases ?? {}, rules);
        return {
          workspaceId: currentWorkspaceId(),
          payRunId: run.id,
          employeeId: e.id,
          jobTitle: e.jobTitle,
          payType: e.payType,
          payRate: e.payRate,
          hours: b.hours,
          ...this.stored(c),
        };
      }),
    });
    await this.reimbursements.link(run.id);
    await this.announce(user, { id: run.id, periodStart: input.periodStart, periodEnd: input.periodEnd }, "REGULAR");
    return this.get(user, run.id);
  }

  private stored(c: ReturnType<PayrollService["calculate"]>) {
    return {
      lines: c.lines as unknown as Prisma.InputJsonValue,
      gross: c.gross,
      taxes: c.taxes,
      deductions: c.deductions,
      net: c.net,
      employerTaxes: c.employerTaxes,
      bases: c.bases as Prisma.InputJsonValue,
      taxYear: c.taxYear,
      taxTablesOutdated: c.taxTablesOutdated,
    };
  }

  private async draftRun(id: string) {
    const run = await this.prisma.payRun.findUnique({ where: { id }, select: { id: true, status: true, payDate: true, payFrequency: true, kind: true, periodStart: true, periodEnd: true } });
    if (!run) throw notFound("Pay run");
    if (run.status !== "DRAFT") throw bad("status", "Only a draft pay run can change. Send it back to draft first.", "locked");
    return run;
  }

  /**
   * Imports approved hours, salaries and recurring items again and recalculates every payslip of a draft run. Lines
   * added or changed by hand and taxes overridden by hand are kept.
   */
  async recalculate(user: AuthUser, id: string): Promise<PayRunDetail> {
    const run = await this.draftRun(id);
    const slips = await this.prisma.payslip.findMany({
      where: { payRunId: id },
      select: { id: true, lines: true, hours: true, employee: { select: { id: true, payType: true, payRate: true, payFrequency: true, overtimeExempt: true } } },
    });
    const ids = slips.map((s) => s.employee.id);
    const built = run.kind === "REGULAR" ? await this.regularLines(slips.map((s) => s.employee), run.periodStart, run.periodEnd, run.payFrequency, id) : null;
    const taxEmployees = await this.taxEmployees(ids);
    const ytd = await ytdOf(this.prisma, ids, yearOf(run.payDate), run.id);
    const rules = await this.payItems.activeRules();
    await this.prisma.$transaction(
      slips.map((s) => {
        const manual = linesOf(s.lines).filter((l) => !l.auto);
        const fresh = built?.get(s.employee.id);
        // An imported line someone changed by hand stays as they left it: it is not imported a second time.
        const sameLine = (a: PayslipLine, b: PayslipLine) =>
          a.recurringId || b.recurringId ? a.recurringId === b.recurringId : a.expenseId || b.expenseId ? a.expenseId === b.expenseId : !a.typeId && a.kind === b.kind && a.category === b.category && a.label === b.label;
        const imported = (fresh?.lines ?? []).filter((l) => !manual.some((m) => sameLine(m, l)));
        const regularByHand = manual.some((m) => m.category === "REGULAR" && !m.typeId && !m.recurringId);
        const lines = [...imported, ...manual];
        const c = this.calculate(run, taxEmployees.get(s.employee.id)!, lines, ytd.get(s.employee.id)?.bases ?? {}, rules);
        return this.prisma.payslip.update({ where: { id: s.id }, data: { hours: fresh && !regularByHand ? fresh.hours : s.hours, ...this.stored(c) } });
      }),
    );
    await this.reimbursements.link(id);
    await this.prisma.payRun.update({ where: { id }, data: this.prepared(user) });
    return this.get(user, id);
  }

  /** Changes a payslip of a draft run and recalculates its taxes. For hourly employees the regular pay follows the hours. */
  async updatePayslip(user: AuthUser, id: string, input: z.output<typeof payslipInputSchema>): Promise<Payslip> {
    const row = await this.prisma.payslip.findUnique({ where: { id }, select: { payType: true, payRate: true, payRunId: true, employeeId: true, lines: true } });
    if (!row) throw notFound("Payslip");
    const run = await this.draftRun(row.payRunId);
    const correction = run.kind === "CORRECTION";
    const previous = linesOf(row.lines);
    const lines: PayslipLine[] = input.lines.map((l) => {
      if (!correction && l.amount < 0) throw bad("lines", "Amounts cannot be negative outside a correction run.", "amount");
      const before = l.recurringId ? previous.find((p) => p.recurringId === l.recurringId) : l.expenseId ? previous.find((p) => p.expenseId === l.expenseId) : undefined;
      const type = before ?? previous.find((p) => p.typeId && p.typeId === l.typeId);
      return {
        kind: l.kind,
        category: l.category,
        label: l.label,
        amount: l.amount,
        typeId: l.typeId ?? null,
        pretax: type?.pretax ?? "NONE",
        taxable: type?.taxable ?? l.category !== "REIMBURSEMENT",
        hours: l.hours,
        rate: before?.rate ?? previous.find((p) => p.category === l.category && p.rate !== null && p.kind === l.kind)?.rate ?? null,
        // Changing a percentage item's amount by hand fixes it at that amount.
        percent: before && before.percent !== null && before.amount !== l.amount ? null : (l.percent ?? null),
        recurringId: l.recurringId ?? null,
        // Only a request already on this payslip: others are added by the CRM once approved.
        expenseId: l.expenseId && before ? l.expenseId : null,
        // A line keeps being recalculated only while its amount is unchanged.
        auto: l.auto && (before ? before.amount === l.amount || before.percent !== null : previous.some((p) => p.auto && p.kind === l.kind && p.category === l.category && p.amount === l.amount)),
        base: null,
      };
    });
    // Types of new lines (pre-tax treatment, taxable).
    const typeIds = lines.filter((l) => l.typeId).map((l) => l.typeId!);
    if (typeIds.length) {
      const types = await this.prisma.payItemType.findMany({ where: { id: { in: typeIds } } });
      for (const l of lines) {
        const t = types.find((x) => x.id === l.typeId);
        if (t) {
          l.pretax = t.kind === "DEDUCTION" ? (t.pretax as PayslipLine["pretax"]) : "NONE";
          l.taxable = t.kind === "EARNING" ? t.taxable : true;
        }
      }
    }
    let hours = input.hours;
    if (row.payType === "HOURLY" && hours !== null && !correction) {
      const regular = lines.find((l) => l.kind === "EARNING" && l.category === "REGULAR" && l.recurringId === null);
      const rate = decimal(row.payRate);
      // Hours typed by hand stay when the run is recalculated.
      const imported = regular?.auto === true && previous.some((p) => p.auto && p.kind === "EARNING" && p.category === "REGULAR" && p.hours === hours);
      if (regular) Object.assign(regular, { amount: round2(hours * rate), hours, rate, auto: imported });
      else lines.unshift(earning("REGULAR", hours * rate, { hours, rate, auto: false }));
    } else if (correction) hours = null;
    const overrides: PayslipLine[] = Object.entries(input.taxOverrides)
      .filter(([, amount]) => amount !== null)
      .map(([code, amount]) => ({ ...earning(code, amount!), kind: (code.endsWith("_ER") || code === "FUTA" || code === "CA_ETT" || previous.some((p) => p.category === code && p.kind === "EMPLOYER") ? "EMPLOYER" : "TAX") as PayslipLine["kind"], auto: false }));
    const employee = (await this.taxEmployees([row.employeeId])).get(row.employeeId)!;
    const ytd = await ytdOf(this.prisma, [row.employeeId], yearOf(run.payDate), run.id);
    const c = this.calculate(run, employee, [...lines, ...overrides], ytd.get(row.employeeId)?.bases ?? {}, await this.payItems.activeRules());
    if (!correction && c.net < 0) throw bad("lines", "Taxes and deductions cannot be larger than the gross pay.", "negative");
    const updated = await this.prisma.payslip.update({ where: { id }, data: { hours, ...this.stored(c) }, select: PAYSLIP_SELECT });
    await this.reimbursements.link(run.id);
    await this.prisma.payRun.update({ where: { id: run.id }, data: this.prepared(user) });
    return toPayslip(updated);
  }

  /** Payroll manage approves a draft run someone else prepared (administrators may approve their own). */
  async approve(user: AuthUser, id: string): Promise<PayRunDetail> {
    const run = await this.prisma.payRun.findUnique({ where: { id }, select: { id: true, periodStart: true, periodEnd: true, status: true, preparedById: true, _count: { select: { payslips: true } } } });
    if (!run) throw notFound("Pay run");
    if (run.status !== "DRAFT") throw bad("status", "Only a draft pay run can be approved.", "locked");
    if (run.preparedById === user.id && user.role !== "ADMIN") throw new ForbiddenException("Someone other than the person who prepared this pay run must approve it.");
    if (run._count.payslips === 0) throw bad("payslips", "This pay run has no payslips.", "empty");
    const negative = await this.prisma.payslip.count({ where: { payRunId: id, net: { lt: 0 }, payRun: { kind: "REGULAR" } } });
    if (negative) throw bad("payslips", "A payslip has a negative net pay.", "negative");
    if (!(await this.reimbursements.linked(id))) throw bad("payslips", "A reimbursement on a payslip is no longer approved, or another pay run pays it. Recalculate the run.", "expenses");
    await this.prisma.payRun.update({ where: { id }, data: { status: "APPROVED", approvedAt: new Date(), approvedById: user.id, approvedByName: user.name, returnedReason: null } });
    await this.logRun(user, "payrun.approved", run);
    await this.alerts.payRun(user, run, "APPROVED");
    return this.get(user, id);
  }

  /** Sends an approved run back to draft (Payroll edit), with the reason. */
  async returnToDraft(user: AuthUser, id: string, reason: string): Promise<PayRunDetail> {
    const run = await this.prisma.payRun.findUnique({ where: { id }, select: { id: true, periodStart: true, periodEnd: true, status: true, preparedById: true } });
    if (!run) throw notFound("Pay run");
    if (run.status !== "APPROVED") throw bad("status", "Only an approved pay run can go back to draft.", "locked");
    await this.prisma.payRun.update({ where: { id }, data: { status: "DRAFT", approvedAt: null, approvedById: null, approvedByName: null, returnedReason: reason } });
    await this.logRun(user, "payrun.returned", run, { reason });
    await this.alerts.payRun(user, run, "RETURNED");
    return this.get(user, id);
  }

  /** Locks an approved run for good and tells each employee their payslip is ready. */
  async finalize(user: AuthUser, id: string): Promise<PayRunDetail> {
    const run = await this.prisma.payRun.findUnique({ where: { id }, select: { status: true, periodStart: true, periodEnd: true, payslips: { select: { employee: { select: { userId: true } } } } } });
    if (!run) throw notFound("Pay run");
    if (run.status === "FINALIZED") throw bad("status", "This pay run is already finalized.", "locked");
    if (run.status !== "APPROVED") throw bad("status", "A pay run must be approved before it is finalized.", "notApproved");
    await this.prisma.payRun.update({ where: { id }, data: { status: "FINALIZED", finalizedAt: new Date() } });
    await this.logRun(user, "payrun.finalized", { id, ...run }, { payslips: run.payslips.length });
    await this.paystubs.createForRun(id);
    await this.notifications.notify({
      userIds: run.payslips.map((p) => p.employee.userId).filter((v): v is string => Boolean(v)),
      actorId: user.id,
      type: "PAYSLIP_READY",
      data: { from: run.periodStart, to: run.periodEnd },
      link: "/admin/my-hr?view=pay",
    });
    return this.get(user, id);
  }

  /**
   * An off-cycle run for some employees of a finalized run. Its payslips start empty: Payroll edit adds the missing
   * earnings or deductions (negative amounts take back what was overpaid) and taxes are figured at supplemental rates.
   */
  async createCorrection(user: AuthUser, id: string, input: z.output<typeof correctionRunInputSchema>): Promise<PayRunDetail> {
    const original = await this.prisma.payRun.findUnique({
      where: { id },
      select: { status: true, periodStart: true, periodEnd: true, payFrequency: true, payslips: { select: { employeeId: true, jobTitle: true, payType: true, payRate: true } } },
    });
    if (!original) throw notFound("Pay run");
    if (original.status !== "FINALIZED") throw bad("status", "Only a finalized pay run can be corrected. Change the draft instead.", "notFinalized");
    const chosen = original.payslips.filter((p) => input.employeeIds.includes(p.employeeId));
    if (chosen.length !== new Set(input.employeeIds).size) throw bad("employeeIds", "Choose employees paid in this run.", "invalid");
    const run = await this.prisma.payRun.create({
      data: {
        workspaceId: currentWorkspaceId(),
        kind: "CORRECTION",
        correctsId: id,
        periodStart: original.periodStart,
        periodEnd: original.periodEnd,
        payDate: input.payDate,
        payFrequency: original.payFrequency,
        notes: input.notes,
        createdById: user.id,
        ...this.prepared(user),
        payslips: {
          create: chosen.map((p) => ({ workspaceId: currentWorkspaceId(), employeeId: p.employeeId, jobTitle: p.jobTitle, payType: p.payType, payRate: p.payRate, lines: [], gross: 0, deductions: 0, net: 0 })),
        },
      },
      select: { id: true, periodStart: true, periodEnd: true },
    });
    await this.announce(user, run, "CORRECTION");
    return this.get(user, run.id);
  }

  /** Only draft runs can be deleted (MANAGE). */
  async remove(user: AuthUser, id: string): Promise<void> {
    const run = await this.prisma.payRun.findUnique({ where: { id }, select: { id: true, periodStart: true, periodEnd: true, status: true } });
    if (!run) throw notFound("Pay run");
    if (run.status === "FINALIZED") throw bad("status", "A finalized pay run cannot be deleted.", "locked");
    await this.prisma.payRun.delete({ where: { id } });
    await this.logRun(user, "payrun.removed", run);
  }

  /** One line per employee: for the accountant. Earnings, taxes, deductions and employer taxes each get a column. */
  async exportCsv(user: AuthUser, id: string): Promise<{ fileName: string; csv: string }> {
    const run = await this.get(user, id);
    const labelsOf = (kind: string) => [...new Set(run.payslips.flatMap((p) => p.lines.filter((l) => l.kind === kind).map(nameOf)))];
    const earnings = labelsOf("EARNING");
    const taxes = labelsOf("TAX");
    const deductions = labelsOf("DEDUCTION");
    const employer = labelsOf("EMPLOYER");
    const header = ["Employee", "Job title", "Pay type", "Rate", "Hours", ...earnings, "Gross", ...taxes, "Total taxes", ...deductions, "Total deductions", "Net", ...employer, "Total employer taxes"];
    const amountFor = (p: Payslip, kind: string, label: string) => round2(p.lines.filter((l) => l.kind === kind && nameOf(l) === label).reduce((s, l) => s + l.amount, 0));
    const rows = run.payslips.map((p) => [
      p.employee.name,
      p.jobTitle,
      p.payType,
      p.payRate,
      p.hours ?? "",
      ...earnings.map((label) => amountFor(p, "EARNING", label)),
      p.gross,
      ...taxes.map((label) => amountFor(p, "TAX", label)),
      p.taxes,
      ...deductions.map((label) => amountFor(p, "DEDUCTION", label)),
      p.deductions,
      p.net,
      ...employer.map((label) => amountFor(p, "EMPLOYER", label)),
      p.employerTaxes,
    ]);
    const suffix = run.kind === "CORRECTION" ? `-correction-${run.payDate}` : "";
    return { fileName: `payroll-${run.periodStart}-to-${run.periodEnd}${suffix}.csv`, csv: csvFile([header, ...rows]) };
  }

  // ---- Payslips ----

  /** A payslip, with year to date: for Payroll, or for its employee once its run is finalized. */
  async payslip(user: AuthUser, id: string): Promise<PayslipDetail> {
    const row = await this.prisma.payslip.findUnique({ where: { id }, select: PAYSLIP_SELECT });
    if (!row) throw notFound("Payslip");
    const own = row.employee.userId === user.id && row.payRun.status === "FINALIZED";
    if (!own && !hasPayroll(user, "VIEW")) throw notFound("Payslip");
    const year = yearOf(row.payRun.payDate);
    const acc = (await ytdOf(this.prisma, [row.employee.id], year, row.payRun.id, row.payRun.payDate)).get(row.employee.id) ?? emptyYtd();
    const p = toPayslip(row);
    addToYtd(acc, { ...p, bases: {} });
    return { ...p, ytd: ytdOut(year, acc), company: await this.paystubs.company() };
  }

  async forEmployee(employeeId: string, finalizedOnly: boolean): Promise<Payslip[]> {
    const rows = await this.prisma.payslip.findMany({
      where: { employeeId, ...(finalizedOnly ? { payRun: { status: "FINALIZED" } } : {}) },
      orderBy: { payRun: { payDate: "desc" } },
      take: 60,
      select: PAYSLIP_SELECT,
    });
    return rows.map((row) => toPayslip(row));
  }
}
