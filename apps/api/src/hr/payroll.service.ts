import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import {
  PERIODS_PER_YEAR,
  type PayRunDetail,
  type payRunInputSchema,
  type PayRunSummary,
  type Payslip,
  type payslipInputSchema,
  type PayslipLine,
} from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { notFound } from "../common/prisma-errors";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { bad, decimal, employeeRef, hasPayroll, round2 } from "./hr-common";
import { currentWorkspaceId } from "../workspace/context";
import { TimesheetsService } from "./timesheets.service";

const PAYSLIP_SELECT = {
  id: true,
  hours: true,
  lines: true,
  gross: true,
  deductions: true,
  net: true,
  jobTitle: true,
  payType: true,
  payRate: true,
  payRun: { select: { id: true, periodStart: true, periodEnd: true, payDate: true, status: true, payFrequency: true } },
  employee: { select: { id: true, firstName: true, lastName: true, currency: true, userId: true, overtimeExempt: true } },
} satisfies Prisma.PayslipSelect;

type PayslipRow = Prisma.PayslipGetPayload<{ select: typeof PAYSLIP_SELECT }>;

type Hours = Awaited<ReturnType<TimesheetsService["approvedHours"]>> extends Map<string, infer H> ? H : never;

/** Hours from approved timesheets matter for people paid by the hour or paid overtime. */
const usesTimesheets = (row: { payType: string; employee: { overtimeExempt: boolean } }) => row.payType === "HOURLY" || !row.employee.overtimeExempt;

function toPayslip(row: PayslipRow, hours?: Hours): Payslip {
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
      hours && usesTimesheets(row)
        ? { approved: hours.approved, expected: hours.expected, regularHours: hours.regularHours, leaveHours: hours.leaveHours, overtimeHours: hours.overtimeHours, doubleHours: hours.doubleHours }
        : null,
    lines: (row.lines as PayslipLine[]) ?? [],
    gross: decimal(row.gross),
    deductions: decimal(row.deductions),
    net: decimal(row.net),
    currency: row.employee.currency,
  };
}

/** Gross, deductions and net from the lines. */
function totals(lines: PayslipLine[]) {
  const gross = round2(lines.filter((l) => l.kind === "EARNING").reduce((sum, l) => sum + l.amount, 0));
  const deductions = round2(lines.filter((l) => l.kind === "DEDUCTION").reduce((sum, l) => sum + l.amount, 0));
  return { gross, deductions, net: round2(gross - deductions) };
}

/** A CSV cell: quoted, and protected against spreadsheet formulas. */
function cell(value: string | number): string {
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Payroll records. HR creates a pay run for a period; each active employee paid at that frequency gets a payslip,
 * pre-filled with their regular pay (salary ÷ pay periods, or hours × rate). HR adds earnings and deductions as
 * amounts (the CRM does not compute taxes), then finalizes: the run is locked and each employee sees their payslip.
 */
@Injectable()
export class PayrollService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly timesheets: TimesheetsService,
  ) {}

  async list(): Promise<PayRunSummary[]> {
    const runs = await this.prisma.payRun.findMany({ orderBy: { periodEnd: "desc" }, take: 100, include: { payslips: { select: { gross: true, net: true } } } });
    return runs.map((run) => ({
      id: run.id,
      periodStart: run.periodStart,
      periodEnd: run.periodEnd,
      payDate: run.payDate,
      payFrequency: run.payFrequency,
      status: run.status,
      employeeCount: run.payslips.length,
      totalGross: round2(run.payslips.reduce((s, p) => s + decimal(p.gross), 0)),
      totalNet: round2(run.payslips.reduce((s, p) => s + decimal(p.net), 0)),
      createdAt: run.createdAt.toISOString(),
    }));
  }

  async get(id: string): Promise<PayRunDetail> {
    const run = await this.prisma.payRun.findUnique({ where: { id }, include: { payslips: { select: PAYSLIP_SELECT, orderBy: { employee: { firstName: "asc" } } } } });
    if (!run) throw notFound("Pay run");
    const hours = await this.timesheets.approvedHours(
      run.payslips.map((p) => ({ id: p.employee.id, payFrequency: run.payFrequency })),
      run.periodStart,
      run.periodEnd,
    );
    const payslips = run.payslips.map((row) => toPayslip(row, hours.get(row.employee.id)));
    return {
      id: run.id,
      periodStart: run.periodStart,
      periodEnd: run.periodEnd,
      payDate: run.payDate,
      payFrequency: run.payFrequency,
      status: run.status,
      notes: run.notes,
      finalizedAt: run.finalizedAt?.toISOString() ?? null,
      createdAt: run.createdAt.toISOString(),
      employeeCount: payslips.length,
      totalGross: round2(payslips.reduce((s, p) => s + p.gross, 0)),
      totalDeductions: round2(payslips.reduce((s, p) => s + p.deductions, 0)),
      totalNet: round2(payslips.reduce((s, p) => s + p.net, 0)),
      payslips,
    };
  }

  async create(user: AuthUser, input: z.output<typeof payRunInputSchema>): Promise<PayRunDetail> {
    const employees = await this.prisma.employee.findMany({
      where: { status: { not: "TERMINATED" }, payFrequency: input.payFrequency, startDate: { lte: input.periodEnd } },
      select: { id: true, jobTitle: true, payType: true, payRate: true, payFrequency: true, overtimeExempt: true },
    });
    if (employees.length === 0) throw bad("payFrequency", "No active employee is paid at this frequency.", "empty");
    const periods = PERIODS_PER_YEAR[input.payFrequency];
    // Only approved timesheets bring hours: regular and paid time off at the rate, overtime at the rule's rates.
    const approved = await this.timesheets.approvedHours(employees, input.periodStart, input.periodEnd);
    const run = await this.prisma.payRun.create({
      data: {
        workspaceId: currentWorkspaceId(),
        periodStart: input.periodStart,
        periodEnd: input.periodEnd,
        payDate: input.payDate,
        payFrequency: input.payFrequency,
        notes: input.notes,
        createdById: user.id,
        payslips: {
          create: employees.map((e) => {
            const rate = decimal(e.payRate);
            const h = approved.get(e.id)!;
            // Salaried: the period's share of the annual salary, with overtime at the hourly equivalent (2,080 hours a
            // year) when not exempt. Hourly: the approved hours (0 until timesheets are approved).
            const hourly = e.payType === "HOURLY" ? rate : rate / 2080;
            const lines: PayslipLine[] = [{ kind: "EARNING", label: "Regular pay", amount: e.payType === "SALARY" ? round2(rate / periods) : round2(h.regularHours * rate) }];
            if (e.payType === "HOURLY" && h.leaveHours > 0) lines.push({ kind: "EARNING", label: "Paid time off", amount: round2(h.leaveHours * rate) });
            if (!e.overtimeExempt || e.payType === "HOURLY") {
              if (h.overtimeHours > 0) lines.push({ kind: "EARNING", label: "Overtime", amount: round2(h.overtimeHours * hourly * h.overtimeRate) });
              if (h.doubleHours > 0) lines.push({ kind: "EARNING", label: "Double time", amount: round2(h.doubleHours * hourly * h.doubleRate) });
            }
            const sums = totals(lines);
            return { workspaceId: currentWorkspaceId(), employeeId: e.id, jobTitle: e.jobTitle, payType: e.payType, payRate: e.payRate, hours: e.payType === "HOURLY" ? h.regularHours : null, lines, ...sums };
          }),
        },
      },
      select: { id: true },
    });
    return this.get(run.id);
  }

  /** Changes a payslip of a draft run. For hourly employees the regular pay follows the hours. */
  async updatePayslip(id: string, input: z.output<typeof payslipInputSchema>): Promise<Payslip> {
    const row = await this.prisma.payslip.findUnique({ where: { id }, select: { payType: true, payRate: true, payRun: { select: { status: true } } } });
    if (!row) throw notFound("Payslip");
    if (row.payRun.status !== "DRAFT") throw bad("status", "This pay run is finalized and can no longer change.", "locked");
    let lines = input.lines;
    if (row.payType === "HOURLY" && input.hours !== null) {
      const regular = round2(input.hours * decimal(row.payRate));
      const rest = lines.filter((l, i) => !(i === 0 && l.kind === "EARNING" && l.label === "Regular pay"));
      lines = [{ kind: "EARNING", label: "Regular pay", amount: regular }, ...rest];
    }
    const sums = totals(lines);
    if (sums.net < 0) throw bad("lines", "Deductions cannot be larger than the gross pay.", "negative");
    const updated = await this.prisma.payslip.update({ where: { id }, data: { hours: input.hours, lines, ...sums }, select: PAYSLIP_SELECT });
    return toPayslip(updated);
  }

  /** Locks the run and tells each employee their payslip is ready. */
  async finalize(user: AuthUser, id: string): Promise<PayRunDetail> {
    const run = await this.prisma.payRun.findUnique({ where: { id }, select: { status: true, periodStart: true, periodEnd: true, payslips: { select: { employee: { select: { userId: true } } } } } });
    if (!run) throw notFound("Pay run");
    if (run.status !== "DRAFT") throw bad("status", "This pay run is already finalized.", "locked");
    await this.prisma.payRun.update({ where: { id }, data: { status: "FINALIZED", finalizedAt: new Date() } });
    await this.notifications.notify({
      userIds: run.payslips.map((p) => p.employee.userId).filter((v): v is string => Boolean(v)),
      actorId: user.id,
      type: "PAYSLIP_READY",
      data: { title: `${run.periodStart} – ${run.periodEnd}` },
      link: "/admin/my-hr",
    });
    return this.get(id);
  }

  /** Only draft runs can be deleted (MANAGE). */
  async remove(id: string): Promise<void> {
    const run = await this.prisma.payRun.findUnique({ where: { id }, select: { status: true } });
    if (!run) throw notFound("Pay run");
    if (run.status !== "DRAFT") throw bad("status", "A finalized pay run cannot be deleted.", "locked");
    await this.prisma.payRun.delete({ where: { id } });
  }

  /** One line per employee: for the accountant or the payroll provider. */
  async exportCsv(id: string): Promise<{ fileName: string; csv: string }> {
    const run = await this.get(id);
    const deductionLabels = [...new Set(run.payslips.flatMap((p) => p.lines.filter((l) => l.kind === "DEDUCTION").map((l) => l.label)))];
    const earningLabels = [...new Set(run.payslips.flatMap((p) => p.lines.filter((l) => l.kind === "EARNING").map((l) => l.label)))];
    const header = ["Employee", "Job title", "Pay type", "Rate", "Hours", ...earningLabels, "Gross", ...deductionLabels, "Total deductions", "Net"];
    const amountFor = (p: Payslip, kind: string, label: string) => round2(p.lines.filter((l) => l.kind === kind && l.label === label).reduce((s, l) => s + l.amount, 0));
    const rows = run.payslips.map((p) => [
      p.employee.name,
      p.jobTitle,
      p.payType,
      p.payRate,
      p.hours ?? "",
      ...earningLabels.map((label) => amountFor(p, "EARNING", label)),
      p.gross,
      ...deductionLabels.map((label) => amountFor(p, "DEDUCTION", label)),
      p.deductions,
      p.net,
    ]);
    const csv = [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
    return { fileName: `payroll-${run.periodStart}-to-${run.periodEnd}.csv`, csv: `﻿${csv}\r\n` };
  }

  // ---- Payslips ----

  /** A payslip: for HR, or for its employee once the run is finalized. */
  async payslip(user: AuthUser, id: string): Promise<Payslip> {
    const row = await this.prisma.payslip.findUnique({ where: { id }, select: PAYSLIP_SELECT });
    if (!row) throw notFound("Payslip");
    const own = row.employee.userId === user.id && row.payRun.status === "FINALIZED";
    if (!own && !hasPayroll(user, "VIEW")) throw notFound("Payslip");
    return toPayslip(row);
  }

  async forEmployee(employeeId: string, finalizedOnly: boolean): Promise<Payslip[]> {
    const rows = await this.prisma.payslip.findMany({
      where: { employeeId, ...(finalizedOnly ? { payRun: { status: "FINALIZED" } } : {}) },
      orderBy: { payRun: { periodEnd: "desc" } },
      take: 60,
      select: PAYSLIP_SELECT,
    });
    return rows.map((row) => toPayslip(row));
  }
}
