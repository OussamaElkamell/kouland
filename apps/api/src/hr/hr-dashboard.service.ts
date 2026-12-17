import { Controller, Get, Injectable, Query } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { BOARD_STATUSES, hrDashboardQuerySchema, levelAllows, type BoardStatus, type HrDashboard, type TimesheetFlag, type TimesheetPeriod } from "@kouland/contracts";
import type { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { Crm, RequireAccess } from "../auth/crm.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";
import { AttendanceService } from "./attendance.service";
import { addDays, localTime } from "./attendance-rules";
import { decimal, employeeRef, hasPayroll, round2 } from "./hr-common";
import { HrReportsService } from "./hr-reports.service";
import { HrSettingsService } from "./hr-settings.service";
import { PayrollService } from "./payroll.service";
import { linesOf } from "./payroll-ytd";
import { periodFor, recentPeriods } from "./timesheet-rules";
import { TimesheetsService } from "./timesheets.service";

const DAY = 86_400_000;
const PRESENT: BoardStatus[] = ["WORKING", "MEAL", "BREAK", "FINISHED"];
const NOT_EXPECTED: BoardStatus[] = ["ON_LEAVE", "DAY_OFF", "NOT_IN"];

/** Adds amounts by label, largest first; past `keep` labels the rest become one "Other" line (label null → ""). */
function byLabel(lines: Array<{ label: string; amount: number }>, keep: number): Array<{ label: string; amount: number }> {
  const sums = new Map<string, number>();
  for (const line of lines) sums.set(line.label, (sums.get(line.label) ?? 0) + line.amount);
  const sorted = [...sums.entries()].map(([label, amount]) => ({ label, amount: round2(amount) })).filter((l) => l.amount > 0).sort((a, b) => b.amount - a.amount);
  if (sorted.length <= keep) return sorted;
  const rest = sorted.slice(keep - 1).reduce((sum, line) => sum + line.amount, 0);
  return [...sorted.slice(0, keep - 1), { label: "", amount: round2(rest) }];
}

/** Flags that are part of a normal day, or already shown elsewhere. */
const NOT_EXCEPTIONS: TimesheetFlag[] = ["IN_PROGRESS"];

/** The HR overview: headcount, time off, attendance today and over the chosen dates, and payroll, each by access. */
@Injectable()
export class HrDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attendance: AttendanceService,
    private readonly payroll: PayrollService,
    private readonly timesheets: TimesheetsService,
    private readonly reports: HrReportsService,
    private readonly settings: HrSettingsService,
  ) {}

  async get(user: AuthUser, query: z.output<typeof hrDashboardQuerySchema>): Promise<HrDashboard> {
    const workspace = await this.prisma.workspace.findUniqueOrThrow({ where: { id: currentWorkspaceId() }, select: { timeZone: true } });
    const today = localTime(new Date(), workspace.timeZone).date;
    const from = query.from ?? `${today.slice(0, 7)}-01`;
    const to = query.to ?? today;
    const who: Prisma.EmployeeWhereInput = { ...(query.employeeId ? { id: query.employeeId } : {}), ...(query.departmentId ? { departmentId: query.departmentId } : {}) };
    const seesAttendance = user.role === "ADMIN" || levelAllows(user.access.ATTENDANCE, "VIEW");
    const { periodAnchor } = await this.settings.get();
    const [headcount, timeOff, attendance, hours, payroll, employees, departments, frequencies] = await Promise.all([
      this.headcount(today, who),
      this.timeOff(today, who),
      seesAttendance ? this.attendanceToday(who) : null,
      seesAttendance ? this.hours(who, from, to < today ? to : today) : null,
      hasPayroll(user, "VIEW") ? this.payrollSummary(who, query.to ?? null, today, periodAnchor) : null,
      this.prisma.employee.findMany({ where: { status: { not: "TERMINATED" } }, orderBy: [{ firstName: "asc" }, { lastName: "asc" }], select: { id: true, firstName: true, lastName: true } }),
      this.prisma.department.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
      this.frequencies(),
    ]);
    return {
      headcount,
      timeOff,
      attendance,
      hours,
      payroll,
      from,
      to,
      periods: frequencies.flatMap((frequency) => recentPeriods(today, frequency, periodAnchor, 6)),
      employees: employees.map(employeeRef),
      departments,
    };
  }

  /** The pay frequencies in use, most used first. */
  private async frequencies(who: Prisma.EmployeeWhereInput = {}) {
    const rows = await this.prisma.employee.groupBy({ by: ["payFrequency"], where: { ...who, status: { not: "TERMINATED" } }, _count: true });
    return rows.sort((a, b) => b._count - a._count).map((row) => row.payFrequency);
  }

  /** Hours and exceptions between two dates. */
  private async hours(who: Prisma.EmployeeWhereInput, from: string, to: string): Promise<NonNullable<HrDashboard["hours"]>> {
    const people = from > to ? [] : await this.timesheets.figures(who, from, to);
    const outside = await this.reports.outside(people.map((p) => p.employee.id), from, to);
    const days = people.flatMap(({ employee, days: list }) => list.map((day) => ({ employee: { id: employee.id, name: employee.name }, day })));
    const count = (flag: TimesheetFlag) => days.filter((d) => d.day.flags.includes(flag)).length;
    const exceptions = days
      .map(({ employee, day }) => ({
        employee,
        date: day.date,
        flags: [...day.flags.filter((flag) => !NOT_EXCEPTIONS.includes(flag)), ...(outside.has(`${employee.id}:${day.date}`) ? (["OUTSIDE"] as const) : [])],
      }))
      .filter((e) => e.flags.length > 0)
      .sort((a, b) => b.date.localeCompare(a.date) || a.employee.name.localeCompare(b.employee.name));
    const extra = people.map((p) => ({ employee: { id: p.employee.id, name: p.employee.name }, minutes: p.totals.overtimeMinutes + p.totals.doubleMinutes }));
    return {
      workedMinutes: people.reduce((s, p) => s + p.totals.workedMinutes, 0),
      overtimeMinutes: extra.reduce((s, p) => s + p.minutes, 0),
      daysWorked: people.reduce((s, p) => s + p.totals.daysWorked, 0),
      lateDays: count("LATE"),
      absentDays: count("ABSENT"),
      // Days off work that would have been worked.
      leaveDays: days.filter((d) => d.day.leave && d.day.leave.minutes > 0).length,
      missingPunches: count("MISSING_PUNCH"),
      outside: outside.size,
      overtimeBy: extra.filter((p) => p.minutes > 0).sort((a, b) => b.minutes - a.minutes).slice(0, 5),
      exceptions: exceptions.slice(0, 8),
      exceptionCount: exceptions.length,
    };
  }

  private async headcount(today: string, who: Prisma.EmployeeWhereInput) {
    const monthStart = `${today.slice(0, 7)}-01`;
    const [statuses, hired, left, departments] = await Promise.all([
      this.prisma.employee.groupBy({ by: ["status"], where: who, _count: true }),
      this.prisma.employee.count({ where: { ...who, startDate: { gte: monthStart, lte: today } } }),
      this.prisma.employee.count({ where: { ...who, endDate: { gte: monthStart, lte: today } } }),
      this.prisma.employee.groupBy({ by: ["departmentId"], where: { ...who, status: { in: ["ACTIVE", "ON_LEAVE"] } }, _count: true }),
    ]);
    const names = await this.prisma.department.findMany({ where: { id: { in: departments.flatMap((d) => (d.departmentId ? [d.departmentId] : [])) } }, select: { id: true, name: true } });
    const count = (status: string) => statuses.find((s) => s.status === status)?._count ?? 0;
    return {
      active: count("ACTIVE"),
      onLeave: count("ON_LEAVE"),
      suspended: count("SUSPENDED"),
      hiredThisMonth: hired,
      leftThisMonth: left,
      byDepartment: departments
        .map((d) => ({ name: names.find((n) => n.id === d.departmentId)?.name ?? null, count: d._count }))
        .sort((a, b) => b.count - a.count),
    };
  }

  private async timeOff(today: string, who: Prisma.EmployeeWhereInput) {
    const soon = new Date(Date.parse(`${today}T00:00:00Z`) + 14 * DAY).toISOString().slice(0, 10);
    const [pending, outToday, upcoming] = await Promise.all([
      this.prisma.leaveRequest.count({ where: { employee: who, status: "PENDING" } }),
      this.prisma.leaveRequest.count({ where: { employee: who, status: "APPROVED", startDate: { lte: today }, endDate: { gte: today } } }),
      this.prisma.leaveRequest.findMany({
        where: { employee: who, status: "APPROVED", endDate: { gte: today }, startDate: { lte: soon } },
        orderBy: { startDate: "asc" },
        take: 6,
        select: { id: true, startDate: true, endDate: true, days: true, leaveType: { select: { name: true } }, employee: { select: { id: true, firstName: true, lastName: true } } },
      }),
    ]);
    return {
      pending,
      outToday,
      upcoming: upcoming.map((r) => ({ id: r.id, employee: employeeRef(r.employee), type: r.leaveType.name, startDate: r.startDate, endDate: r.endDate, days: decimal(r.days) })),
    };
  }

  private async attendanceToday(who: Prisma.EmployeeWhereInput) {
    const rows = await this.attendance.boardRows(who, () => false, new Date());
    const counts = Object.fromEntries(BOARD_STATUSES.map((status) => [status, rows.filter((row) => row.status === status).length])) as Record<BoardStatus, number>;
    const expected = rows.filter((row) => !NOT_EXPECTED.includes(row.status));
    return {
      counts,
      expected: expected.length,
      present: expected.filter((row) => PRESENT.includes(row.status)).length,
      missingClockOuts: rows.reduce((sum, row) => sum + row.missingClockOuts.length, 0),
      pendingCorrections: rows.reduce((sum, row) => sum + row.pendingCorrections, 0),
    };
  }

  private async payrollSummary(who: Prisma.EmployeeWhereInput, paidUpTo: string | null, today: string, anchor: string): Promise<NonNullable<HrDashboard["payroll"]>> {
    const upTo = paidUpTo ? { lte: paidUpTo } : undefined;
    const end = paidUpTo ?? today;
    const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)) - 12 + i, 1)).toISOString().slice(0, 7));
    const [recent, finalized, draft, waiting, paid, frequencies] = await Promise.all([
      this.payroll.list({ employee: who, ...(paidUpTo ? { paidUpTo } : {}) }),
      this.prisma.payRun.findMany({
        where: { status: "FINALIZED", payDate: upTo, payslips: { some: { employee: who } } },
        orderBy: [{ payDate: "desc" }, { periodEnd: "desc" }],
        take: 2,
        select: { id: true, periodStart: true, periodEnd: true, payDate: true, payslips: { where: { employee: who }, select: { gross: true, deductions: true, taxes: true, net: true, lines: true, employee: { select: { currency: true } } } } },
      }),
      this.prisma.payRun.findFirst({
        where: { status: "DRAFT" },
        orderBy: { periodEnd: "asc" },
        select: { id: true, periodStart: true, periodEnd: true, payDate: true, payslips: { select: { gross: true } } },
      }),
      this.prisma.payRun.groupBy({ by: ["status"], where: { status: { in: ["DRAFT", "APPROVED"] } }, _count: true }),
      this.prisma.payslip.findMany({
        where: { employee: who, payRun: { status: "FINALIZED", payDate: { gte: `${months[0]}-01`, lte: paidUpTo ?? `${months[11]}-31` } } },
        select: { gross: true, employerTaxes: true, employee: { select: { currency: true } }, payRun: { select: { payDate: true } } },
      }),
      this.frequencies(who),
    ]);
    const currencies = new Map<string, number>();
    for (const run of finalized) for (const p of run.payslips) currencies.set(p.employee.currency, (currencies.get(p.employee.currency) ?? 0) + 1);
    if (currencies.size === 0) currencies.set((await this.prisma.employee.findFirst({ where: who, select: { currency: true } }))?.currency ?? "USD", 1);
    const currency = [...currencies.entries()].sort((a, b) => b[1] - a[1])[0]![0];

    const totals = (run: (typeof finalized)[number]) => {
      const slips = run.payslips.filter((p) => p.employee.currency === currency);
      const gross = round2(slips.reduce((s, p) => s + decimal(p.gross), 0));
      return {
        id: run.id,
        periodStart: run.periodStart,
        periodEnd: run.periodEnd,
        payDate: run.payDate,
        employeeCount: slips.length,
        gross,
        // Taxes withheld count as deductions here.
        deductions: round2(slips.reduce((s, p) => s + decimal(p.deductions) + decimal(p.taxes), 0)),
        net: round2(slips.reduce((s, p) => s + decimal(p.net), 0)),
        averageGross: slips.length ? round2(gross / slips.length) : 0,
        // Category codes (REGULAR, FIT…) stand in for labels; the screen translates them.
        lines: slips.flatMap((p) => linesOf(p.lines).map((l) => ({ kind: l.kind, label: l.label && l.label !== "×2" ? l.label : (l.category ?? ""), amount: l.amount }))),
      };
    };
    const [latestRun, previousRun] = finalized.map(totals);
    const strip = ({ lines: _lines, ...rest }: ReturnType<typeof totals>) => rest;
    const monthly = months.map((month) => {
      const slips = paid.filter((p) => p.employee.currency === currency && p.payRun.payDate.startsWith(month));
      return { month, gross: round2(slips.reduce((s, p) => s + decimal(p.gross), 0)), employerTaxes: round2(slips.reduce((s, p) => s + decimal(p.employerTaxes), 0)) };
    });
    const upcoming: TimesheetPeriod[] = [];
    for (const frequency of frequencies) {
      const last = await this.prisma.payRun.findFirst({ where: { kind: "REGULAR", payFrequency: frequency }, orderBy: { periodEnd: "desc" }, select: { periodEnd: true } });
      upcoming.push(periodFor(last ? addDays(last.periodEnd, 1) : today, frequency, anchor));
    }
    const runs = (status: string) => waiting.find((w) => w.status === status)?._count ?? 0;
    return {
      toApprove: runs("DRAFT"),
      toFinalize: runs("APPROVED"),
      upcoming: upcoming.sort((a, b) => a.end.localeCompare(b.end)),
      monthly,
      currency,
      otherCurrencies: currencies.size > 1,
      latest: latestRun
        ? {
            ...strip(latestRun),
            earnings: byLabel(latestRun.lines.filter((l) => l.kind === "EARNING"), 6),
            deductionLines: byLabel(latestRun.lines.filter((l) => l.kind === "DEDUCTION" || l.kind === "TAX"), 6),
          }
        : null,
      previous: previousRun ? strip(previousRun) : null,
      recent: recent.slice(0, 5),
      draft: draft
        ? { id: draft.id, periodStart: draft.periodStart, periodEnd: draft.periodEnd, payDate: draft.payDate, payslips: draft.payslips.length, ready: draft.payslips.filter((p) => decimal(p.gross) > 0).length }
        : null,
    };
  }
}

@Controller("hr/dashboard")
@Crm()
export class HrDashboardController {
  constructor(private readonly dashboard: HrDashboardService) {}

  @Get()
  @RequireAccess("HR", "VIEW")
  get(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(hrDashboardQuerySchema)) query: z.output<typeof hrDashboardQuerySchema>): Promise<HrDashboard> {
    return this.dashboard.get(user, query);
  }
}
