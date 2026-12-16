import { Controller, Get, Injectable } from "@nestjs/common";
import { BOARD_STATUSES, levelAllows, type BoardStatus, type HrDashboard } from "@kouland/contracts";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { Crm, RequireAccess } from "../auth/crm.guard";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";
import { AttendanceService } from "./attendance.service";
import { localTime } from "./attendance-rules";
import { decimal, employeeRef, hasPayroll, round2 } from "./hr-common";
import { PayrollService } from "./payroll.service";
import { linesOf } from "./payroll-ytd";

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

/** The HR overview: headcount, time off, today's attendance and the latest payroll, each by access. */
@Injectable()
export class HrDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attendance: AttendanceService,
    private readonly payroll: PayrollService,
  ) {}

  async get(user: AuthUser): Promise<HrDashboard> {
    const workspace = await this.prisma.workspace.findUniqueOrThrow({ where: { id: currentWorkspaceId() }, select: { timeZone: true } });
    const today = localTime(new Date(), workspace.timeZone).date;
    const seesAttendance = user.role === "ADMIN" || levelAllows(user.access.ATTENDANCE, "VIEW");
    const [headcount, timeOff, attendance, payroll] = await Promise.all([
      this.headcount(today),
      this.timeOff(today),
      seesAttendance ? this.attendanceToday(user) : null,
      hasPayroll(user, "VIEW") ? this.payrollSummary() : null,
    ]);
    return { headcount, timeOff, attendance, payroll };
  }

  private async headcount(today: string) {
    const monthStart = `${today.slice(0, 7)}-01`;
    const [statuses, hired, left, departments] = await Promise.all([
      this.prisma.employee.groupBy({ by: ["status"], _count: true }),
      this.prisma.employee.count({ where: { startDate: { gte: monthStart, lte: today } } }),
      this.prisma.employee.count({ where: { endDate: { gte: monthStart, lte: today } } }),
      this.prisma.employee.groupBy({ by: ["departmentId"], where: { status: { in: ["ACTIVE", "ON_LEAVE"] } }, _count: true }),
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

  private async timeOff(today: string) {
    const soon = new Date(Date.parse(`${today}T00:00:00Z`) + 14 * DAY).toISOString().slice(0, 10);
    const [pending, outToday, upcoming] = await Promise.all([
      this.prisma.leaveRequest.count({ where: { status: "PENDING" } }),
      this.prisma.leaveRequest.count({ where: { status: "APPROVED", startDate: { lte: today }, endDate: { gte: today } } }),
      this.prisma.leaveRequest.findMany({
        where: { status: "APPROVED", endDate: { gte: today }, startDate: { lte: soon } },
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

  private async attendanceToday(user: AuthUser) {
    const board = await this.attendance.board(user);
    const counts = Object.fromEntries(BOARD_STATUSES.map((status) => [status, board.rows.filter((row) => row.status === status).length])) as Record<BoardStatus, number>;
    const expected = board.rows.filter((row) => !NOT_EXPECTED.includes(row.status));
    return {
      counts,
      expected: expected.length,
      present: expected.filter((row) => PRESENT.includes(row.status)).length,
      missingClockOuts: board.rows.reduce((sum, row) => sum + row.missingClockOuts.length, 0),
      pendingCorrections: board.rows.reduce((sum, row) => sum + row.pendingCorrections, 0),
    };
  }

  private async payrollSummary(): Promise<NonNullable<HrDashboard["payroll"]>> {
    const [recent, finalized, draft] = await Promise.all([
      this.payroll.list(),
      this.prisma.payRun.findMany({
        where: { status: "FINALIZED" },
        orderBy: [{ payDate: "desc" }, { periodEnd: "desc" }],
        take: 2,
        select: { id: true, periodStart: true, periodEnd: true, payDate: true, payslips: { select: { gross: true, deductions: true,
            taxes: true, net: true, lines: true, employee: { select: { currency: true } } } } },
      }),
      this.prisma.payRun.findFirst({
        where: { status: "DRAFT" },
        orderBy: { periodEnd: "asc" },
        select: { id: true, periodStart: true, periodEnd: true, payDate: true, payslips: { select: { gross: true } } },
      }),
    ]);
    const currencies = new Map<string, number>();
    for (const run of finalized) for (const p of run.payslips) currencies.set(p.employee.currency, (currencies.get(p.employee.currency) ?? 0) + 1);
    if (currencies.size === 0) currencies.set((await this.prisma.employee.findFirst({ select: { currency: true } }))?.currency ?? "USD", 1);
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
    return {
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
  get(@CurrentUser() user: AuthUser): Promise<HrDashboard> {
    return this.dashboard.get(user);
  }
}
