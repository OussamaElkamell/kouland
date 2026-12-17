import { ForbiddenException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  BUILT_IN_OVERTIME_RULES,
  levelAllows,
  minutesToHours,
  overtimeRuleFor,
  readShifts,
  timesheetTotalsSchema,
  type AccessLevel,
  type BreakPolicy,
  type breakPolicyInputSchema,
  type OvertimeRule,
  type overtimeRuleInputSchema,
  type OvertimeValues,
  type PayFrequency,
  type ScheduleDay,
  type Timesheet,
  type TimesheetDay,
  type TimesheetList,
  type TimesheetPeriod,
  type TimesheetSummary,
  type TimesheetTotals,
} from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { isUniqueViolation, notFound, taken } from "../common/prisma-errors";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";
import { addDays, fromFirstClockIn, localTime, sortPunches } from "./attendance-rules";
import { EmployeesService } from "./employees.service";
import { HrAlertsService } from "./hr-alerts.service";
import { bad, decimal, EMPLOYEE_SUMMARY_SELECT, employeeRef, toEmployeeSummary } from "./hr-common";
import { HrSettingsService } from "./hr-settings.service";
import { applyOvertime, breakPolicyFor, dayFigures, datesFrom, periodFor, recentPeriods, totalsOf, weekStartOf, type BreakRule } from "./timesheet-rules";

const DAY = 86_400_000;
const PERIODS_SHOWN = 8;

const EMPLOYEE_SELECT = {
  ...EMPLOYEE_SUMMARY_SELECT,
  userId: true,
  startDate: true,
  endDate: true,
  taxCountry: true,
  taxRegion: true,
  employmentType: true,
  payFrequency: true,
  payType: true,
  overtimeExempt: true,
  schedule: { select: { timeZone: true, days: true, graceMinutes: true } },
} satisfies Prisma.EmployeeSelect;
type Worker = Prisma.EmployeeGetPayload<{ select: typeof EMPLOYEE_SELECT }>;

/** What approval keeps: the totals, and the overtime rates payroll uses. */
type StoredTotals = TimesheetTotals & { overtimeRate: number; doubleRate: number };

interface Computed {
  days: TimesheetDay[];
  totals: TimesheetTotals;
  rule: OvertimeValues | null;
  blockers: TimesheetSummary["blockers"];
  timeZone: string;
}

const hasAttendance = (user: AuthUser, level: AccessLevel) => user.role === "ADMIN" || levelAllows(user.access.ATTENDANCE, level);

const toPolicy = (row: Prisma.BreakPolicyGetPayload<object>): BreakPolicy => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  paid: row.paid,
  minutes: row.minutes,
  maxPerDay: row.maxPerDay,
  minShiftMinutes: row.minShiftMinutes,
  dueAfterMinutes: row.dueAfterMinutes,
  employmentTypes: row.employmentTypes,
  country: row.country,
  region: row.region,
  isActive: row.isActive,
});

const ruleValues = (row: Prisma.OvertimeRuleGetPayload<object>): OvertimeValues & { id: string } => ({
  id: row.id,
  name: row.name,
  country: row.country,
  region: row.region,
  dailyMinutes: row.dailyMinutes,
  doubleDailyMinutes: row.doubleDailyMinutes,
  weeklyMinutes: row.weeklyMinutes,
  seventhDay: row.seventhDay,
  overtimeRate: decimal(row.overtimeRate),
  doubleRate: decimal(row.doubleRate),
});

/**
 * Break policies, overtime rules and timesheets. A timesheet is worked out live from the punches, approved time off and
 * the rules until it is approved; approval keeps a copy, locks the period's punches and makes the hours available to
 * payroll. Managers and department heads approve their team's; Attendance (edit) approves anyone's and reopens.
 */
@Injectable()
export class TimesheetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly employees: EmployeesService,
    private readonly settings: HrSettingsService,
    private readonly alerts: HrAlertsService,
  ) {}

  private subject(worker: Worker) {
    return { ...employeeRef(worker), userId: worker.userId };
  }

  // ---- Break policies ----

  async policies(): Promise<BreakPolicy[]> {
    const rows = await this.prisma.breakPolicy.findMany({ orderBy: [{ kind: "asc" }, { name: "asc" }] });
    return rows.map(toPolicy);
  }

  async savePolicy(id: string | null, input: z.output<typeof breakPolicyInputSchema>): Promise<BreakPolicy> {
    if (id && !(await this.prisma.breakPolicy.count({ where: { id } }))) throw notFound("Break policy");
    const row = id
      ? await this.prisma.breakPolicy.update({ where: { id }, data: input })
      : await this.prisma.breakPolicy.create({ data: { ...input, workspaceId: currentWorkspaceId() } });
    return toPolicy(row);
  }

  async removePolicy(id: string): Promise<void> {
    const { count } = await this.prisma.breakPolicy.deleteMany({ where: { id } });
    if (count === 0) throw notFound("Break policy");
  }

  /** The policies that apply to an employee, per kind. */
  policiesOf(all: BreakRule[], employee: { taxCountry: string; taxRegion: string | null; employmentType: string }) {
    return { MEAL: breakPolicyFor(all, "MEAL", employee), REST: breakPolicyFor(all, "REST", employee) };
  }

  async activePolicies(): Promise<BreakRule[]> {
    return this.prisma.breakPolicy.findMany({ where: { isActive: true } });
  }

  // ---- Overtime rules ----

  private async ownRules(): Promise<Array<OvertimeValues & { id: string }>> {
    const rows = await this.prisma.overtimeRule.findMany({ orderBy: [{ country: "asc" }, { region: "asc" }] });
    return rows.map(ruleValues);
  }

  /** The built-in rules (marked when replaced) and the workspace's own, by place. */
  async overtimeRules(): Promise<OvertimeRule[]> {
    const own = await this.ownRules();
    const builtIn = BUILT_IN_OVERTIME_RULES.map(({ note, ...rule }) => ({
      ...rule,
      id: null,
      builtIn: true,
      replaced: own.some((o) => o.country === rule.country && o.region === rule.region),
      note,
    }));
    const mine = own.map((rule) => ({ ...rule, builtIn: false, replaced: false, note: null }));
    return [...builtIn, ...mine].sort((a, b) => a.country.localeCompare(b.country) || (a.region ?? "").localeCompare(b.region ?? "") || Number(a.builtIn) - Number(b.builtIn));
  }

  async saveRule(id: string | null, input: z.output<typeof overtimeRuleInputSchema>): Promise<OvertimeRule> {
    if (id && !(await this.prisma.overtimeRule.count({ where: { id } }))) throw notFound("Overtime rule");
    const data = { ...input, country: input.country! };
    // The database lets two "whole country" rules (no state) through: check here.
    if (await this.prisma.overtimeRule.count({ where: { country: data.country, region: data.region, ...(id ? { id: { not: id } } : {}) } })) {
      throw taken("region", "There is already a rule of yours for this place.");
    }
    try {
      const row = id
        ? await this.prisma.overtimeRule.update({ where: { id }, data })
        : await this.prisma.overtimeRule.create({ data: { ...data, workspaceId: currentWorkspaceId() } });
      return (await this.overtimeRules()).find((rule) => rule.id === row.id)!;
    } catch (error) {
      if (isUniqueViolation(error)) throw taken("region", "There is already a rule of yours for this place.");
      throw error;
    }
  }

  async removeRule(id: string): Promise<void> {
    const { count } = await this.prisma.overtimeRule.deleteMany({ where: { id } });
    if (count === 0) throw notFound("Overtime rule");
  }

  // ---- Who sees and decides what ----

  /** Null: everyone (Attendance access). Otherwise the person's team; 403 when there is none. */
  async scope(user: AuthUser): Promise<string[] | null> {
    if (hasAttendance(user, "VIEW")) return null;
    const team = await this.employees.team(user);
    if (team.length === 0) throw new ForbiddenException("You do not have access to this.");
    return team.map((member) => member.id);
  }

  /** Whose timesheets the person may approve: everyone with Attendance edit, else their team; never their own, except administrators. */
  private async approver(user: AuthUser): Promise<(employee: { id: string; userId: string | null }) => boolean> {
    const all = hasAttendance(user, "EDIT");
    const team = all ? new Set<string>() : new Set((await this.employees.team(user)).map((member) => member.id));
    return (employee) => (employee.userId === user.id ? user.role === "ADMIN" : all || team.has(employee.id));
  }

  // ---- Working out timesheets ----

  private async zone(): Promise<string> {
    const row = await this.prisma.workspace.findUniqueOrThrow({ where: { id: currentWorkspaceId() }, select: { timeZone: true } });
    return row.timeZone;
  }

  /** The live figures of a period for several employees. */
  private async compute(workers: Worker[], period: TimesheetPeriod): Promise<Map<string, Computed>> {
    const result = new Map<string, Computed>();
    if (workers.length === 0) return result;
    const ids = workers.map((w) => w.id);
    const [{ workweekStart }, workspaceZone, policies, own] = await Promise.all([this.settings.get(), this.zone(), this.activePolicies(), this.ownRules()]);
    const from = weekStartOf(period.start, workweekStart);
    const now = new Date();
    const [events, leave, pending] = await Promise.all([
      this.prisma.attendanceEvent.findMany({
        where: { employeeId: { in: ids }, voidedById: null, at: { gte: new Date(Date.parse(`${from}T00:00:00Z`) - 2 * DAY), lte: new Date(Date.parse(`${period.end}T00:00:00Z`) + 3 * DAY) } },
        orderBy: { at: "asc" },
        select: { id: true, employeeId: true, kind: true, at: true, timeZone: true, workDate: true, lateMinutes: true },
      }),
      this.prisma.leaveRequest.findMany({
        where: { employeeId: { in: ids }, status: "APPROVED", startDate: { lte: period.end }, endDate: { gte: from } },
        select: { employeeId: true, startDate: true, endDate: true, leaveType: { select: { name: true, paid: true } } },
      }),
      this.prisma.attendanceCorrection.findMany({ where: { employeeId: { in: ids }, status: "PENDING", workDate: { gte: from, lte: period.end } }, select: { employeeId: true, workDate: true } }),
    ]);
    for (const worker of workers) {
      const timeZone = worker.schedule?.timeZone || workspaceZone;
      const scheduleDays = (worker.schedule?.days ?? []) as unknown as ScheduleDay[];
      const today = localTime(now, timeZone).date;
      const mine = events.filter((e) => e.employeeId === worker.id);
      const { shifts } = readShifts(fromFirstClockIn(sortPunches(mine)), now);
      const byDate = new Map<string, typeof shifts>();
      for (const shift of shifts) {
        const first = shift.events[0]!;
        const date = first.workDate ?? localTime(first.at, first.timeZone).date;
        byDate.set(date, [...(byDate.get(date) ?? []), shift]);
      }
      const policiesOf = this.policiesOf(policies, worker);
      const rule = worker.overtimeExempt ? null : overtimeRuleFor(worker.taxCountry, worker.taxRegion, own);
      const all = datesFrom(from, period.end).map((date) => {
        const employed = date >= worker.startDate && (!worker.endDate || date <= worker.endDate);
        const off = leave.find((l) => l.employeeId === worker.id && l.startDate <= date && l.endDate >= date);
        return dayFigures({
          date,
          shifts: byDate.get(date) ?? [],
          scheduleDays: employed ? scheduleDays : [],
          grace: worker.schedule?.graceMinutes ?? 0,
          timeZone,
          leave: off && employed ? off.leaveType : null,
          policies: policiesOf,
          pendingCorrection: pending.some((c) => c.employeeId === worker.id && c.workDate === date),
          today,
          now,
        });
      });
      const days = applyOvertime(all, rule, workweekStart).filter((d) => d.date >= period.start);
      const flags = new Set(days.flatMap((d) => d.flags));
      const blockers: TimesheetSummary["blockers"] = [];
      if (period.end >= today) blockers.push("NOT_OVER");
      for (const flag of ["MISSING_PUNCH", "PENDING_CORRECTION", "IN_PROGRESS"] as const) if (flags.has(flag)) blockers.push(flag);
      result.set(worker.id, { days, totals: totalsOf(days), rule, blockers, timeZone });
    }
    return result;
  }

  private async rowsFor(ids: string[], periodStart: string) {
    const rows = await this.prisma.timesheet.findMany({ where: { employeeId: { in: ids }, periodStart } });
    return new Map(rows.map((row) => [row.employeeId, row]));
  }

  private employeeOf(worker: Worker) {
    const { id, employeeNumber, firstName, lastName, preferredName, name, jobTitle, department, hasPhoto } = toEmployeeSummary(worker);
    return { id, employeeNumber, firstName, lastName, preferredName, name, jobTitle, department, hasPhoto, overtimeExempt: worker.overtimeExempt };
  }

  private async periodOf(worker: Worker, date: string | undefined): Promise<TimesheetPeriod> {
    const { periodAnchor } = await this.settings.get();
    return periodFor(date ?? localTime(new Date(), worker.schedule?.timeZone || (await this.zone())).date, worker.payFrequency, periodAnchor);
  }

  /** Each employee's days between two dates, worked out now: for the dashboard and the attendance report. */
  async figures(where: Prisma.EmployeeWhereInput, from: string, to: string) {
    const workers = await this.prisma.employee.findMany({
      where: { AND: [where, { startDate: { lte: to }, OR: [{ status: { not: "TERMINATED" } }, { endDate: { gte: from } }] }] },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      select: EMPLOYEE_SELECT,
    });
    const computed = await this.compute(workers, { start: from, end: to, frequency: "MONTHLY" });
    return workers.map((worker) => ({ employee: this.employeeOf(worker), ...computed.get(worker.id)! }));
  }

  /** Every timesheet whose period starts between two dates: the approved copy, or the figures so far. */
  async sheets(where: Prisma.EmployeeWhereInput, from: string, to: string) {
    const { periodAnchor } = await this.settings.get();
    const today = localTime(new Date(), await this.zone()).date;
    const last = to < today ? to : today;
    const workers = await this.prisma.employee.findMany({
      where: { AND: [where, { startDate: { lte: last }, OR: [{ status: { not: "TERMINATED" } }, { endDate: { gte: from } }] }] },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      select: EMPLOYEE_SELECT,
    });
    const out: Array<{ employee: ReturnType<TimesheetsService["employeeOf"]>; period: TimesheetPeriod; status: TimesheetSummary["status"]; totals: TimesheetTotals; approvedBy: string | null }> = [];
    for (const frequency of new Set(workers.map((w) => w.payFrequency))) {
      let period = periodFor(from, frequency, periodAnchor);
      if (period.start < from) period = periodFor(addDays(period.end, 1), frequency, periodAnchor);
      for (; period.start <= last; period = periodFor(addDays(period.end, 1), frequency, periodAnchor)) {
        const there = workers.filter((w) => w.payFrequency === frequency && w.startDate <= period.end && (!w.endDate || w.endDate >= period.start));
        const stored = await this.rowsFor(there.map((w) => w.id), period.start);
        const live = await this.compute(there.filter((w) => stored.get(w.id)?.status !== "APPROVED"), period);
        for (const worker of there) {
          const row = stored.get(worker.id);
          out.push({
            employee: this.employeeOf(worker),
            period,
            status: row?.status ?? "OPEN",
            totals: live.get(worker.id)?.totals ?? timesheetTotalsSchema.parse(row!.totals),
            approvedBy: row?.approvedByName ?? null,
          });
        }
      }
    }
    return out.sort((a, b) => a.period.start.localeCompare(b.period.start) || a.employee.name.localeCompare(b.employee.name));
  }

  /** One employee's timesheet: the approved copy, or worked out now. */
  private async build(user: AuthUser, worker: Worker, period: TimesheetPeriod, canApprove: boolean): Promise<Timesheet> {
    const row = await this.prisma.timesheet.findUnique({ where: { employeeId_periodStart: { employeeId: worker.id, periodStart: period.start } } });
    const status = row?.status ?? "OPEN";
    const live = status === "APPROVED" ? null : (await this.compute([worker], period)).get(worker.id)!;
    const zone = worker.schedule?.timeZone || (await this.zone());
    const own = worker.userId === user.id;
    const blockers = live?.blockers ?? [];
    return {
      employee: this.employeeOf(worker),
      period,
      status,
      totals: live ? live.totals : timesheetTotalsSchema.parse(row!.totals),
      blockers,
      canApprove: canApprove && status !== "APPROVED" && blockers.length === 0,
      timeZone: live?.timeZone ?? zone,
      ruleName: live ? (live.rule?.name ?? null) : row!.ruleName,
      days: live ? live.days : (row!.days as unknown as TimesheetDay[]),
      submittedAt: row?.submittedAt?.toISOString() ?? null,
      approvedAt: row?.approvedAt?.toISOString() ?? null,
      approvedBy: row?.approvedByName ?? null,
      reopenedAt: row?.reopenedAt?.toISOString() ?? null,
      reopenedBy: row?.reopenedByName ?? null,
      reopenReason: row?.reopenReason ?? null,
      canReopen: status === "APPROVED" && hasAttendance(user, "EDIT") && (!own || user.role === "ADMIN"),
      canSubmit: own && status === "OPEN" && !blockers.some((b) => b !== "NOT_OVER") && period.end <= localTime(new Date(), zone).date,
    };
  }

  private async worker(id: string): Promise<Worker> {
    const row = await this.prisma.employee.findUnique({ where: { id }, select: EMPLOYEE_SELECT });
    if (!row) throw notFound("Employee");
    return row;
  }

  // ---- Reading ----

  async list(user: AuthUser, query: { frequency: PayFrequency; period?: string }): Promise<TimesheetList> {
    const ids = await this.scope(user);
    const { periodAnchor } = await this.settings.get();
    const today = localTime(new Date(), await this.zone()).date;
    const period = periodFor(query.period ?? today, query.frequency, periodAnchor);
    const inScope = ids ? { id: { in: ids } } : {};
    const [workers, frequencies] = await Promise.all([
      this.prisma.employee.findMany({
        where: { ...inScope, payFrequency: query.frequency, startDate: { lte: period.end }, OR: [{ status: { not: "TERMINATED" } }, { endDate: { gte: period.start } }] },
        orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
        select: EMPLOYEE_SELECT,
      }),
      this.prisma.employee.groupBy({ by: ["payFrequency"], where: { ...inScope, status: { not: "TERMINATED" } } }),
    ]);
    const stored = await this.rowsFor(
      workers.map((w) => w.id),
      period.start,
    );
    const open = workers.filter((w) => stored.get(w.id)?.status !== "APPROVED");
    const live = await this.compute(open, period);
    const mayApprove = await this.approver(user);
    return {
      period,
      periods: recentPeriods(today, query.frequency, periodAnchor, PERIODS_SHOWN),
      frequencies: frequencies.map((f) => f.payFrequency),
      rows: workers.map((worker) => {
        const row = stored.get(worker.id);
        const computed = live.get(worker.id);
        const status = row?.status ?? "OPEN";
        const blockers = computed?.blockers ?? [];
        return {
          employee: this.employeeOf(worker),
          period,
          status,
          totals: computed ? computed.totals : timesheetTotalsSchema.parse(row!.totals),
          blockers,
          canApprove: mayApprove(worker) && status !== "APPROVED" && blockers.length === 0,
        };
      }),
    };
  }

  async get(user: AuthUser, employeeId: string, date: string | undefined): Promise<Timesheet> {
    const ids = await this.scope(user);
    if (ids && !ids.includes(employeeId)) throw new ForbiddenException("You do not have access to this.");
    const worker = await this.worker(employeeId);
    return this.build(user, worker, await this.periodOf(worker, date), (await this.approver(user))(worker));
  }

  async mine(user: AuthUser, date: string | undefined): Promise<Timesheet & { periods: TimesheetPeriod[] }> {
    const worker = await this.me(user);
    const { periodAnchor } = await this.settings.get();
    const today = localTime(new Date(), worker.schedule?.timeZone || (await this.zone())).date;
    const sheet = await this.build(user, worker, await this.periodOf(worker, date), false);
    return { ...sheet, periods: recentPeriods(today, worker.payFrequency, periodAnchor, PERIODS_SHOWN) };
  }

  private async me(user: AuthUser): Promise<Worker> {
    const row = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: EMPLOYEE_SELECT });
    if (!row) throw notFound("Employee");
    return row;
  }

  // ---- Deciding ----

  private async lock(tx: Prisma.TransactionClient, employeeId: string): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "employees" WHERE "id" = ${employeeId} FOR UPDATE`;
  }

  /** The employee confirms their hours for a period that has ended (or ends today). */
  async submit(user: AuthUser, date: string): Promise<Timesheet> {
    const worker = await this.me(user);
    const period = await this.periodOf(worker, date);
    const sheet = await this.build(user, worker, period, false);
    if (!sheet.canSubmit) throw bad("period", sheet.status === "OPEN" ? "Fix the missing punches and wait for corrections first." : "This timesheet was already sent.", "notReady");
    await this.prisma.timesheet.upsert({
      where: { employeeId_periodStart: { employeeId: worker.id, periodStart: period.start } },
      create: { workspaceId: currentWorkspaceId(), employeeId: worker.id, periodStart: period.start, periodEnd: period.end, status: "SUBMITTED", submittedAt: new Date() },
      update: { status: "SUBMITTED", submittedAt: new Date() },
    });
    await this.alerts.timesheetSent(user, this.subject(worker), period.start, period.end);
    return this.build(user, worker, period, false);
  }

  async approve(user: AuthUser, employeeId: string, date: string): Promise<Timesheet> {
    const worker = await this.worker(employeeId);
    if (!(await this.approver(user))(worker)) throw new ForbiddenException("You cannot approve this timesheet.");
    const period = await this.periodOf(worker, date);
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, worker.id);
      const existing = await tx.timesheet.findUnique({ where: { employeeId_periodStart: { employeeId: worker.id, periodStart: period.start } } });
      if (existing?.status === "APPROVED") throw bad("period", "This timesheet is already approved.", "alreadyApproved");
      const live = (await this.compute([worker], period)).get(worker.id)!;
      if (live.blockers.length) throw bad("period", "This timesheet cannot be approved yet.", live.blockers[0]!);
      const totals: StoredTotals = { ...live.totals, overtimeRate: live.rule?.overtimeRate ?? 1.5, doubleRate: live.rule?.doubleRate ?? 2 };
      const data = {
        status: "APPROVED" as const,
        approvedAt: new Date(),
        approvedById: user.id,
        approvedByName: user.name,
        days: live.days as unknown as Prisma.InputJsonValue,
        totals: totals as unknown as Prisma.InputJsonValue,
        ruleName: live.rule?.name ?? null,
      };
      await tx.timesheet.upsert({
        where: { employeeId_periodStart: { employeeId: worker.id, periodStart: period.start } },
        create: { workspaceId: currentWorkspaceId(), employeeId: worker.id, periodStart: period.start, periodEnd: period.end, ...data },
        update: data,
      });
      await tx.hrAuditLog.create({
        data: { workspaceId: currentWorkspaceId(), employeeId: worker.id, actorId: user.id, actorName: user.name, action: "timesheet.approved", details: { periodStart: period.start, periodEnd: period.end, totals } as unknown as Prisma.InputJsonValue },
      });
    });
    await this.alerts.timesheetDecided(user, this.subject(worker), period.start, period.end, "APPROVED");
    return this.build(user, worker, period, true);
  }

  /** Attendance (edit) reopens an approved timesheet, unless a finalized pay run already paid that period. */
  async reopen(user: AuthUser, employeeId: string, date: string, reason: string): Promise<Timesheet> {
    if (!hasAttendance(user, "EDIT")) throw new ForbiddenException("You cannot reopen timesheets.");
    const worker = await this.worker(employeeId);
    if (worker.userId === user.id && user.role !== "ADMIN") throw new ForbiddenException("You cannot reopen your own timesheet.");
    const period = await this.periodOf(worker, date);
    const paid = await this.prisma.payslip.count({ where: { employeeId, payRun: { status: "FINALIZED", periodStart: { lte: period.end }, periodEnd: { gte: period.start } } } });
    if (paid) throw bad("period", "A finalized pay run already paid this period.", "paid");
    const { count } = await this.prisma.timesheet.updateMany({
      where: { employeeId, periodStart: period.start, status: "APPROVED" },
      data: { status: "OPEN", approvedAt: null, approvedById: null, approvedByName: null, days: Prisma.DbNull, totals: Prisma.DbNull, ruleName: null, reopenedAt: new Date(), reopenedByName: user.name, reopenReason: reason },
    });
    if (count === 0) throw bad("period", "This timesheet is not approved.", "notApproved");
    await this.prisma.hrAuditLog.create({
      data: { workspaceId: currentWorkspaceId(), employeeId, actorId: user.id, actorName: user.name, action: "timesheet.reopened", details: { periodStart: period.start, reason } },
    });
    await this.alerts.timesheetDecided(user, this.subject(worker), period.start, period.end, "REOPENED");
    return this.build(user, worker, period, (await this.approver(user))(worker));
  }

  // ---- Used by attendance and payroll ----

  /** Refuses a change to a day inside an approved timesheet. */
  async assertOpen(tx: Prisma.TransactionClient, employeeId: string, workDate: string): Promise<void> {
    const locked = await tx.timesheet.count({ where: { employeeId, status: "APPROVED", periodStart: { lte: workDate }, periodEnd: { gte: workDate } } });
    if (locked) throw bad("workDate", "This day is in an approved timesheet: it must be reopened first.", "locked");
  }

  /**
   * Hours from the approved timesheets inside a pay period, per employee, with how many timesheets were expected (the
   * employee's pay periods inside it) and the overtime rates.
   */
  async approvedHours(employees: Array<{ id: string; payFrequency: PayFrequency }>, start: string, end: string) {
    const { periodAnchor } = await this.settings.get();
    const rows = await this.prisma.timesheet.findMany({
      where: { employeeId: { in: employees.map((e) => e.id) }, status: "APPROVED", periodStart: { gte: start }, periodEnd: { lte: end } },
      select: { employeeId: true, totals: true },
    });
    const result = new Map<string, { approved: number; expected: number; regularHours: number; leaveHours: number; overtimeHours: number; doubleHours: number; overtimeRate: number; doubleRate: number }>();
    for (const employee of employees) {
      let expected = 0;
      for (let period = periodFor(start, employee.payFrequency, periodAnchor); period.start <= end; period = periodFor(addDays(period.end, 1), employee.payFrequency, periodAnchor)) {
        if (period.start >= start && period.end <= end) expected++;
      }
      const mine = rows.filter((r) => r.employeeId === employee.id).map((r) => r.totals as unknown as StoredTotals);
      const sum = (pick: (t: StoredTotals) => number) => minutesToHours(mine.reduce((s, t) => s + pick(t), 0));
      result.set(employee.id, {
        approved: mine.length,
        expected: Math.max(expected, 1),
        regularHours: sum((t) => t.regularMinutes),
        leaveHours: sum((t) => t.paidLeaveMinutes),
        overtimeHours: sum((t) => t.overtimeMinutes),
        doubleHours: sum((t) => t.doubleMinutes),
        overtimeRate: mine[0]?.overtimeRate ?? 1.5,
        doubleRate: mine[0]?.doubleRate ?? 2,
      });
    }
    return result;
  }
}
