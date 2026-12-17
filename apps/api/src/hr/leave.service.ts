import { ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import {
  weekdaysBetween,
  type LeaveBalance,
  type leaveDecisionSchema,
  type leaveListQuerySchema,
  type LeaveRequest,
  type leaveRequestInputSchema,
  type LeaveType,
  type leaveTypeInputSchema,
  type Page,
} from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { isUniqueViolation, notFound } from "../common/prisma-errors";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { HrAuditService } from "./hr-audit.service";
import { bad, decimal, employeeRef, fullName, hasHr } from "./hr-common";
import { currentWorkspaceId } from "../workspace/context";

const REQUEST_SELECT = {
  id: true,
  startDate: true,
  endDate: true,
  days: true,
  reason: true,
  status: true,
  decidedAt: true,
  decisionNote: true,
  createdAt: true,
  employee: { select: { id: true, firstName: true, lastName: true } },
  leaveType: { select: { id: true, name: true } },
  decidedBy: { select: { id: true, name: true } },
} satisfies Prisma.LeaveRequestSelect;

type RequestRow = Prisma.LeaveRequestGetPayload<{ select: typeof REQUEST_SELECT }>;

const toRequest = (row: RequestRow): LeaveRequest => ({
  ...row,
  employee: employeeRef(row.employee),
  days: decimal(row.days),
  decidedAt: row.decidedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
});

const toType = (row: { id: string; name: string; paid: boolean; daysPerYear: Prisma.Decimal; isActive: boolean }): LeaveType => ({ ...row, daysPerYear: decimal(row.daysPerYear) });

/**
 * Time off: types with yearly days, an employee's balance per type, requests decided by the employee's manager or
 * HR. Weekdays (Monday to Friday) are counted, in the year the leave starts.
 */
@Injectable()
export class LeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: HrAuditService,
  ) {}

  // ---- Types ----

  async types(all = false): Promise<LeaveType[]> {
    const rows = await this.prisma.leaveType.findMany({ where: all ? {} : { isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
    return rows.map(toType);
  }

  async saveType(id: string | null, input: z.output<typeof leaveTypeInputSchema>): Promise<LeaveType> {
    try {
      const row = id ? await this.prisma.leaveType.update({ where: { id }, data: input }) : await this.prisma.leaveType.create({ data: { ...input, workspaceId: currentWorkspaceId() } });
      return toType(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw new ConflictException({ statusCode: 409, message: "A type of time off with this name already exists.", fieldErrors: { name: ["taken"] } });
      throw error;
    }
  }

  // ---- Balances ----

  async balances(employeeId: string, year = new Date().getUTCFullYear()): Promise<LeaveBalance[]> {
    const [types, allowances, requests] = await Promise.all([
      this.types(),
      this.prisma.leaveAllowance.findMany({ where: { employeeId, year } }),
      this.prisma.leaveRequest.findMany({ where: { employeeId, status: { in: ["APPROVED", "PENDING"] }, startDate: { gte: `${year}-01-01`, lte: `${year}-12-31` } }, select: { leaveTypeId: true, status: true, days: true } }),
    ]);
    return types.map((type) => {
      const own = allowances.find((a) => a.leaveTypeId === type.id);
      const allowed = own ? decimal(own.days) : type.daysPerYear > 0 ? type.daysPerYear : null;
      const sum = (status: string) => requests.filter((r) => r.leaveTypeId === type.id && r.status === status).reduce((total, r) => total + decimal(r.days), 0);
      const used = sum("APPROVED");
      const pending = sum("PENDING");
      return { leaveType: type, year, allowed, used, pending, remaining: allowed === null ? null : allowed - used - pending };
    });
  }

  // ---- Requests ----

  async list(query: z.output<typeof leaveListQuerySchema>): Promise<Page<LeaveRequest>> {
    const today = new Date().toISOString().slice(0, 10);
    const where: Prisma.LeaveRequestWhereInput = {
      AND: [
        query.view === "pending" ? { status: "PENDING" } : query.view === "upcoming" ? { status: "APPROVED", endDate: { gte: today } } : {},
        query.employeeId ? { employeeId: query.employeeId } : {},
        query.q ? { OR: [{ employee: { firstName: { contains: query.q, mode: "insensitive" } } }, { employee: { lastName: { contains: query.q, mode: "insensitive" } } }] } : {},
      ],
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.leaveRequest.findMany({ where, orderBy: query.view === "all" ? { startDate: "desc" } : { startDate: "asc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize, select: REQUEST_SELECT }),
      this.prisma.leaveRequest.count({ where }),
    ]);
    return { items: rows.map(toRequest), total, page: query.page, pageSize: query.pageSize };
  }

  async forEmployee(employeeId: string): Promise<LeaveRequest[]> {
    const rows = await this.prisma.leaveRequest.findMany({ where: { employeeId }, orderBy: { startDate: "desc" }, take: 50, select: REQUEST_SELECT });
    return rows.map(toRequest);
  }

  /** Requests waiting for this person as the manager of the employees who asked. */
  async waitingFor(user: AuthUser): Promise<LeaveRequest[]> {
    // Their reports' requests, and their department's when they head it (never their own).
    const rows = await this.prisma.leaveRequest.findMany({
      where: {
        status: "PENDING",
        employee: {
          AND: [
            { OR: [{ manager: { userId: user.id } }, { department: { head: { userId: user.id } } }] },
            // Not their own; employees without an account (userId null) count as "not theirs".
            { OR: [{ userId: null }, { userId: { not: user.id } }] },
          ],
        },
      },
      orderBy: { startDate: "asc" },
      select: REQUEST_SELECT,
    });
    return rows.map(toRequest);
  }

  /** A request by the employee themselves (`self`) or entered by HR for an employee. */
  async create(user: AuthUser, input: z.output<typeof leaveRequestInputSchema>, self: boolean): Promise<LeaveRequest> {
    const employee = self
      ? await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true, firstName: true, lastName: true, status: true, manager: { select: { userId: true } } } })
      : input.employeeId
        ? await this.prisma.employee.findUnique({ where: { id: input.employeeId }, select: { id: true, firstName: true, lastName: true, status: true, manager: { select: { userId: true } } } })
        : null;
    if (!employee) throw self ? notFound("Employee") : bad("employeeId", "Choose the employee.", "required");
    if (employee.status === "TERMINATED") throw bad("employeeId", "This employee has left.");
    const type = await this.prisma.leaveType.findFirst({ where: { id: input.leaveTypeId, isActive: true }, select: { id: true, name: true } });
    if (!type) throw bad("leaveTypeId", "This type of time off does not exist.");
    const overlap = await this.prisma.leaveRequest.count({
      where: { employeeId: employee.id, status: { in: ["PENDING", "APPROVED"] }, startDate: { lte: input.endDate }, endDate: { gte: input.startDate } },
    });
    if (overlap) throw bad("startDate", "There is already time off on these dates.", "overlap");
    const row = await this.prisma.leaveRequest.create({
      data: { workspaceId: currentWorkspaceId(), employeeId: employee.id, leaveTypeId: type.id, startDate: input.startDate, endDate: input.endDate, days: weekdaysBetween(input.startDate, input.endDate), reason: input.reason },
      select: REQUEST_SELECT,
    });
    // The manager decides; without one (or for HR's own entries), the people who can edit HR.
    const managerUserId = employee.manager?.userId ?? null;
    const recipients = managerUserId ? [managerUserId] : await this.notifications.peopleWithAccess("HR", "EDIT", null);
    await this.notifications.notify({
      userIds: recipients,
      actorId: user.id,
      type: "LEAVE_REQUEST",
      data: { by: fullName(employee), title: type.name, when: input.startDate },
      link: managerUserId ? "/admin/my-hr" : "/admin/hr/time-off",
    });
    return toRequest(row);
  }

  /**
   * The employee's manager, the head of their department or HR (edit) approves or refuses. Nobody decides their own
   * request, except administrators.
   */
  async decide(user: AuthUser, id: string, input: z.output<typeof leaveDecisionSchema>): Promise<LeaveRequest> {
    const request = await this.prisma.leaveRequest.findUnique({
      where: { id },
      select: { status: true, startDate: true, endDate: true, employeeId: true, leaveType: { select: { name: true } }, employee: { select: { userId: true, manager: { select: { userId: true } }, department: { select: { head: { select: { userId: true } } } } } } },
    });
    if (!request) throw notFound("Request");
    const isManager = request.employee.manager?.userId === user.id || request.employee.department?.head?.userId === user.id;
    const isSelf = request.employee.userId === user.id;
    if (!(isManager || hasHr(user, "EDIT")) || (isSelf && user.role !== "ADMIN")) throw new ForbiddenException("You cannot decide this request.");
    if (request.status !== "PENDING") throw bad("status", "This request was already decided.");
    const row = await this.prisma.leaveRequest.update({
      where: { id },
      data: { status: input.status, decisionNote: input.note, decidedById: user.id, decidedAt: new Date() },
      select: REQUEST_SELECT,
    });
    await this.audit.log(user, "leave.decided", { employeeId: request.employeeId, details: { status: input.status, type: request.leaveType.name, from: request.startDate, to: request.endDate } });
    if (request.employee.userId) {
      await this.notifications.notify({
        userIds: [request.employee.userId],
        actorId: user.id,
        type: "LEAVE_DECIDED",
        data: { title: request.leaveType.name, status: input.status, when: request.startDate },
        link: "/admin/my-hr",
      });
    }
    return toRequest(row);
  }

  /** The employee withdraws a request (pending, or approved and not started yet); HR may cancel any. */
  async cancel(user: AuthUser, id: string): Promise<LeaveRequest> {
    const request = await this.prisma.leaveRequest.findUnique({ where: { id }, select: { status: true, startDate: true, employee: { select: { userId: true } } } });
    if (!request) throw notFound("Request");
    const isSelf = request.employee.userId === user.id;
    if (!isSelf && !hasHr(user, "EDIT")) throw new ForbiddenException("You cannot cancel this request.");
    const today = new Date().toISOString().slice(0, 10);
    const cancellable = request.status === "PENDING" || (request.status === "APPROVED" && (request.startDate > today || hasHr(user, "EDIT")));
    if (!cancellable) throw bad("status", "This request can no longer be cancelled.");
    const row = await this.prisma.leaveRequest.update({ where: { id }, data: { status: "CANCELLED" }, select: REQUEST_SELECT });
    return toRequest(row);
  }
}
