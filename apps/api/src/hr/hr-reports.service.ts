import { Controller, ForbiddenException, Get, Injectable, Param, Query, Res } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import {
  crmLocaleSchema,
  HR_REPORTS,
  hrReportQuerySchema,
  levelAllows,
  type HrReport,
  type HrReportKind,
  type HrReportOptions,
  type TimesheetFlag,
} from "@kouland/contracts";
import type { Response } from "express";
import { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { Crm } from "../auth/crm.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { PrismaService } from "../prisma/prisma.service";
import { addDays, localTime } from "./attendance-rules";
import { csvFile } from "./csv";
import { HrAuditService } from "./hr-audit.service";
import { bad, decimal, employeeRef, hasPayroll, round2, sendFile } from "./hr-common";
import { PaystubsService } from "./paystubs.service";
import { renderReport } from "./report-pdf";
import { REPORT_WORDS, type ReportColumn } from "./report-words";
import { TimesheetsService } from "./timesheets.service";

type Query = z.output<typeof hrReportQuerySchema>;
type Cell = string | number | null;
type ColumnType = HrReport["columns"][number]["type"];
type Table = { columns: Array<[ReportColumn, ColumnType]>; rows: Cell[][]; totals: Cell[][]; currencies: string[] };

const ATTENDANCE_DAYS = 93;
/** More rows than this makes a PDF of hundreds of pages: the CSV is the right file for it. */
const PDF_ROWS = 3000;
const toHours = (minutes: number) => round2(minutes / 60);

/**
 * Attendance and timesheet reports (Attendance access, or a manager for their own team) and payroll reports (Payroll
 * access): on the screen, as CSV and as PDF, in the person's language. Every file taken out is in the audit log.
 */
@Injectable()
export class HrReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly timesheets: TimesheetsService,
    private readonly paystubs: PaystubsService,
    private readonly audit: HrAuditService,
  ) {}

  /** The reports the person may open, and whom they can filter by. 403 when there is none. */
  async options(user: AuthUser): Promise<HrReportOptions> {
    const attendance = user.role === "ADMIN" || levelAllows(user.access.ATTENDANCE, "VIEW");
    const payroll = hasPayroll(user, "VIEW");
    // Someone with neither may still manage a team.
    const team = attendance ? null : await this.timesheets.scope(user).catch(() => []);
    if (team?.length === 0 && !payroll) throw new ForbiddenException("You do not have access to this.");
    const kinds = HR_REPORTS.filter((kind) => (kind === "payroll" ? payroll : !team || team.length > 0));
    const employees = await this.prisma.employee.findMany({
      where: team && !payroll ? { id: { in: team } } : {},
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      select: { id: true, firstName: true, lastName: true, department: { select: { id: true, name: true } } },
    });
    const departments = new Map(employees.flatMap((e) => (e.department ? [[e.department.id, e.department] as const] : [])));
    return { kinds, employees: employees.map(employeeRef), departments: [...departments.values()].sort((a, b) => a.name.localeCompare(b.name)) };
  }

  async report(user: AuthUser, kind: HrReportKind, query: Query): Promise<HrReport> {
    const words = REPORT_WORDS[this.locale(user)];
    const table = kind === "attendance" ? await this.attendance(user, query) : kind === "timesheets" ? await this.sheets(user, query) : await this.payroll(user, query);
    return {
      kind,
      title: words.titles[kind],
      columns: table.columns.map(([key, type]) => ({ key, label: words.columns[key], type })),
      rows: table.rows,
      totals: table.rows.length ? table.totals : [],
      currencies: table.currencies,
    };
  }

  /** The report as a file, recorded in the audit log. */
  async file(user: AuthUser, kind: HrReportKind, query: Query): Promise<{ fileName: string; mimeType: string; data: Buffer }> {
    const report = await this.report(user, kind, query);
    if (query.format === "pdf" && report.rows.length > PDF_ROWS) throw bad("to", `A PDF can hold ${PDF_ROWS} lines: choose fewer days or download the CSV.`, "tooMany");
    const name = `${kind}-${query.from}-to-${query.to}`;
    const data =
      query.format === "pdf"
        ? await this.pdf(user, report, query)
        : Buffer.from(csvFile([report.columns.map((c) => c.label), ...[...report.rows, ...report.totals].map((row) => row.map((value) => value ?? ""))]), "utf8");
    await this.audit.log(user, `report.${kind}`, { employeeId: query.employeeId, details: { from: query.from, to: query.to, format: query.format, rows: report.rows.length } });
    return { fileName: `${name}.${query.format}`, mimeType: query.format === "pdf" ? "application/pdf" : "text/csv; charset=utf-8", data };
  }

  private locale(user: AuthUser) {
    return crmLocaleSchema.catch("en").parse(user.locale);
  }

  private async pdf(user: AuthUser, report: HrReport, query: Query): Promise<Buffer> {
    const locale = this.locale(user);
    const words = REPORT_WORDS[locale];
    const intl = locale === "en" ? "en-US" : locale;
    const day = new Intl.DateTimeFormat(intl, { dateStyle: "medium", timeZone: "UTC" });
    const [company, employee, department] = await Promise.all([
      this.paystubs.company(),
      query.employeeId ? this.prisma.employee.findUnique({ where: { id: query.employeeId }, select: { id: true, firstName: true, lastName: true } }) : null,
      query.departmentId ? this.prisma.department.findUnique({ where: { id: query.departmentId }, select: { name: true } }) : null,
    ]);
    const who = [employee && employeeRef(employee).name, department?.name].filter(Boolean).join(" · ") || words.everyone;
    return renderReport(
      report,
      {
        locale,
        company: company.name,
        showLogo: company.showLogo,
        subtitle: `${day.format(new Date(query.from))} – ${day.format(new Date(query.to))} · ${who}`,
        made: words.made(day.format(new Date()), user.name),
      },
      query.size,
    );
  }

  /** The filters, kept inside what the person may see. */
  private async who(user: AuthUser, query: Query): Promise<Prisma.EmployeeWhereInput> {
    const team = await this.timesheets.scope(user);
    return { AND: [team ? { id: { in: team } } : {}, this.filters(query)] };
  }

  private filters(query: Query): Prisma.EmployeeWhereInput {
    return { ...(query.employeeId ? { id: query.employeeId } : {}), ...(query.departmentId ? { departmentId: query.departmentId } : {}) };
  }

  // ---- The three reports ----

  /** One line per person and day with something on it: punches, time off, an absence. */
  private async attendance(user: AuthUser, query: Query): Promise<Table> {
    if ((Date.parse(query.to) - Date.parse(query.from)) / 86_400_000 >= ATTENDANCE_DAYS) throw bad("to", `At most ${ATTENDANCE_DAYS} days.`, "tooLong");
    const words = REPORT_WORDS[this.locale(user)];
    const clock = (iso: string | null, timeZone: string) => (iso ? new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone }).format(new Date(iso)) : null);
    const people = await this.timesheets.figures(await this.who(user, query), query.from, query.to);
    const outside = await this.outside(people.map((p) => p.employee.id), query.from, query.to);
    const lines = people.flatMap(({ employee, days, timeZone }) =>
      days.flatMap((d) => {
        if (!d.firstIn && !d.leave && !d.flags.length) return [];
        const flags: Array<TimesheetFlag | "OUTSIDE"> = [...d.flags, ...(outside.has(`${employee.id}:${d.date}`) ? (["OUTSIDE"] as const) : [])];
        const notes = [d.leave?.name, ...flags.map((flag) => words.flags[flag])].filter(Boolean).join(", ");
        return [{ employee, d, notes, timeZone }];
      }),
    );
    lines.sort((a, b) => a.employee.name.localeCompare(b.employee.name) || a.employee.id.localeCompare(b.employee.id) || a.d.date.localeCompare(b.d.date));
    const sum = (pick: (d: (typeof lines)[number]["d"]) => number) => lines.reduce((s, l) => s + pick(l.d), 0);
    return {
      columns: [
        ["employee", "text"], ["number", "text"], ["department", "text"], ["date", "date"], ["schedule", "text"], ["firstIn", "text"], ["lastOut", "text"], ["worked", "hours"],
        ["overtime", "hours"], ["meal", "minutes"], ["breaks", "minutes"], ["late", "minutes"], ["early", "minutes"], ["notes", "text"],
      ],
      rows: lines.map(({ employee, d, notes, timeZone }) => [
        employee.name, employee.employeeNumber, employee.department?.name ?? null, d.date, d.schedule ? `${d.schedule.start} – ${d.schedule.end}` : null, clock(d.firstIn, timeZone), clock(d.lastOut, timeZone),
        toHours(d.workedMinutes), toHours(d.overtimeMinutes + d.doubleMinutes), d.mealMinutes, d.restMinutes, d.lateMinutes, d.earlyLeaveMinutes, notes || null,
      ]),
      totals: [[
        words.total, null, null, null, null, null, null, toHours(sum((d) => d.workedMinutes)), toHours(sum((d) => d.overtimeMinutes + d.doubleMinutes)), sum((d) => d.mealMinutes), sum((d) => d.restMinutes),
        sum((d) => d.lateMinutes), sum((d) => d.earlyLeaveMinutes), null,
      ]],
      currencies: [],
    };
  }

  /** "employeeId:date" of the days with a punch outside the allowed places. Also used by the dashboard. */
  async outside(employeeIds: string[], from: string, to: string): Promise<Set<string>> {
    const events = await this.prisma.attendanceEvent.findMany({
      where: {
        employeeId: { in: employeeIds },
        placeStatus: "OUTSIDE",
        voidedById: null,
        at: { gte: new Date(`${addDays(from, -1)}T00:00:00Z`), lte: new Date(`${addDays(to, 2)}T00:00:00Z`) },
      },
      select: { employeeId: true, at: true, timeZone: true, workDate: true },
    });
    const days = events.map((e) => ({ id: e.employeeId, date: e.workDate ?? localTime(e.at, e.timeZone).date })).filter((e) => e.date >= from && e.date <= to);
    return new Set(days.map((e) => `${e.id}:${e.date}`));
  }

  /** One line per person and pay period that starts between the dates. */
  private async sheets(user: AuthUser, query: Query): Promise<Table> {
    const words = REPORT_WORDS[this.locale(user)];
    const sheets = await this.timesheets.sheets(await this.who(user, query), query.from, query.to);
    const sum = (pick: (t: (typeof sheets)[number]["totals"]) => number) => sheets.reduce((s, sheet) => s + pick(sheet.totals), 0);
    return {
      columns: [
        ["employee", "text"], ["number", "text"], ["department", "text"], ["periodStart", "date"], ["periodEnd", "date"], ["status", "text"], ["worked", "hours"], ["regular", "hours"], ["overtime", "hours"],
        ["double", "hours"], ["leavePaid", "hours"], ["leaveUnpaid", "hours"], ["daysWorked", "number"], ["lateDays", "number"], ["absentDays", "number"], ["approvedBy", "text"],
      ],
      rows: sheets.map(({ employee, period, status, totals: t, approvedBy }) => [
        employee.name, employee.employeeNumber, employee.department?.name ?? null, period.start, period.end, words.statuses[status], toHours(t.workedMinutes), toHours(t.regularMinutes), toHours(t.overtimeMinutes),
        toHours(t.doubleMinutes), toHours(t.paidLeaveMinutes), toHours(t.unpaidLeaveMinutes), t.daysWorked, t.lateDays, t.absentDays, approvedBy,
      ]),
      totals: [[
        words.total, null, null, null, null, null, toHours(sum((t) => t.workedMinutes)), toHours(sum((t) => t.regularMinutes)), toHours(sum((t) => t.overtimeMinutes)), toHours(sum((t) => t.doubleMinutes)),
        toHours(sum((t) => t.paidLeaveMinutes)), toHours(sum((t) => t.unpaidLeaveMinutes)), sum((t) => t.daysWorked), sum((t) => t.lateDays), sum((t) => t.absentDays), null,
      ]],
      currencies: [],
    };
  }

  /** One line per payslip of the finalized pay runs paid between the dates, with totals per currency. */
  private async payroll(user: AuthUser, query: Query): Promise<Table> {
    if (!hasPayroll(user, "VIEW")) throw new ForbiddenException("You do not have access to this.");
    const words = REPORT_WORDS[this.locale(user)];
    const slips = await this.prisma.payslip.findMany({
      where: { employee: this.filters(query), payRun: { status: "FINALIZED", payDate: { gte: query.from, lte: query.to } } },
      orderBy: [{ payRun: { payDate: "asc" } }, { employee: { firstName: "asc" } }, { employee: { lastName: "asc" } }],
      select: {
        hours: true, gross: true, taxes: true, deductions: true, net: true, employerTaxes: true,
        payRun: { select: { periodStart: true, periodEnd: true, payDate: true, kind: true } },
        employee: { select: { id: true, employeeNumber: true, firstName: true, lastName: true, currency: true, department: { select: { name: true } } } },
      },
    });
    const currencies = [...new Set(slips.map((s) => s.employee.currency))].sort();
    const amounts = (list: typeof slips) => (["gross", "taxes", "deductions", "net", "employerTaxes"] as const).map((key) => round2(list.reduce((s, slip) => s + decimal(slip[key]), 0)));
    const hoursOf = (list: typeof slips) => round2(list.reduce((s, slip) => s + decimal(slip.hours), 0));
    return {
      columns: [
        ["employee", "text"], ["number", "text"], ["department", "text"], ["payDate", "date"], ["periodStart", "date"], ["periodEnd", "date"], ["runKind", "text"], ["hours", "hours"], ["gross", "money"],
        ["taxes", "money"], ["deductions", "money"], ["net", "money"], ["employer", "money"], ["currency", "text"],
      ],
      rows: slips.map((slip) => [
        employeeRef(slip.employee).name, slip.employee.employeeNumber, slip.employee.department?.name ?? null, slip.payRun.payDate, slip.payRun.periodStart, slip.payRun.periodEnd, words.kinds[slip.payRun.kind],
        slip.hours === null ? null : decimal(slip.hours), ...amounts([slip]), slip.employee.currency,
      ]),
      totals: currencies.map((currency) => {
        const same = slips.filter((s) => s.employee.currency === currency);
        return [words.total, null, null, null, null, null, null, hoursOf(same), ...amounts(same), currency];
      }),
      currencies: [...slips.map((s) => s.employee.currency), ...currencies],
    };
  }
}

/** Open to every signed-in person: the service checks their access or their team. */
@Controller("hr/reports")
@Crm()
export class HrReportsController {
  constructor(private readonly reports: HrReportsService) {}

  @Get("options")
  options(@CurrentUser() user: AuthUser): Promise<HrReportOptions> {
    return this.reports.options(user);
  }

  @Get(":kind")
  async report(
    @CurrentUser() user: AuthUser,
    @Param("kind", new ZodValidationPipe(z.enum(HR_REPORTS))) kind: HrReportKind,
    @Query(new ZodValidationPipe(hrReportQuerySchema)) query: Query,
    @Res() res: Response,
  ): Promise<void> {
    if (query.format === "json") res.json(await this.reports.report(user, kind, query));
    else sendFile(res, await this.reports.file(user, kind, query), true);
  }
}
