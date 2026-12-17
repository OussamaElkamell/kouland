import { ForbiddenException, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { RECEIPT_MAX_BYTES, type Reimbursement, type reimbursementDecisionSchema, type reimbursementInputSchema, type reimbursementListQuerySchema } from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { notFound } from "../common/prisma-errors";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";
import { HrAuditService } from "./hr-audit.service";
import { bad, decimal, documentMatches, employeeRef, hasPayroll, imageType, type UploadedFileLike } from "./hr-common";
import { linesOf } from "./payroll-ytd";

const SELECT = {
  id: true,
  amount: true,
  expenseDate: true,
  description: true,
  status: true,
  receiptMime: true,
  decisionNote: true,
  decidedByName: true,
  createdAt: true,
  employee: { select: { id: true, firstName: true, lastName: true, currency: true, userId: true } },
  payslip: { select: { payRun: { select: { status: true, payDate: true } } } },
} satisfies Prisma.ReimbursementRequestSelect;
type Row = Prisma.ReimbursementRequestGetPayload<{ select: typeof SELECT }>;

/**
 * Money employees spent for the company. They ask on My HR, with a receipt; Payroll edit decides (never their own,
 * administrators excepted). An approved request goes into the employee's next pay run by itself, untaxed, and is paid
 * once that run is finalized. `payslipId` says which payslip carries it, so two runs never pay the same request.
 */
@Injectable()
export class ReimbursementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: HrAuditService,
  ) {}

  private view(user: AuthUser, row: Row): Reimbursement {
    const run = row.payslip?.payRun ?? null;
    const own = row.employee.userId === user.id;
    return {
      id: row.id,
      employee: employeeRef(row.employee),
      amount: decimal(row.amount),
      currency: row.employee.currency,
      expenseDate: row.expenseDate,
      description: row.description,
      status: row.status,
      hasReceipt: row.receiptMime !== null,
      decisionNote: row.decisionNote,
      decidedBy: row.decidedByName,
      paidOn: run?.status === "FINALIZED" ? run.payDate : null,
      inPayRun: run !== null && run.status !== "FINALIZED",
      createdAt: row.createdAt.toISOString(),
      canDecide: row.status === "PENDING" && hasPayroll(user, "EDIT") && (!own || user.role === "ADMIN"),
    };
  }

  private async me(user: AuthUser) {
    const row = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true, status: true, firstName: true, lastName: true } });
    if (!row) throw notFound("Employee");
    return row;
  }

  async mine(user: AuthUser): Promise<Reimbursement[]> {
    const employee = await this.me(user);
    const rows = await this.prisma.reimbursementRequest.findMany({ where: { employeeId: employee.id }, orderBy: { createdAt: "desc" }, take: 100, select: SELECT });
    return rows.map((row) => ({ ...this.view(user, row), canDecide: false }));
  }

  async create(user: AuthUser, input: z.output<typeof reimbursementInputSchema>, file: UploadedFileLike | undefined): Promise<Reimbursement> {
    const employee = await this.me(user);
    if (employee.status === "TERMINATED") throw bad("amount", "Only current employees can ask for a reimbursement.", "notActive");
    // A day of slack: the person's calendar may be ahead of the server's.
    if (input.expenseDate > new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)) throw bad("expenseDate", "The expense cannot be in the future.", "future");
    let receipt: { receiptName: string; receiptMime: string; receipt: Uint8Array<ArrayBuffer> } | Record<string, never> = {};
    if (file) {
      if (file.size > RECEIPT_MAX_BYTES) throw bad("file", "The receipt is too large.", "tooLarge");
      const mime = imageType(file.buffer) ?? (file.mimetype === "application/pdf" && documentMatches(file) ? "application/pdf" : null);
      if (!mime) throw bad("file", "The receipt must be a photo or a PDF.", "wrongType");
      receipt = { receiptName: Buffer.from(file.originalname, "latin1").toString("utf8").slice(0, 200), receiptMime: mime, receipt: new Uint8Array(file.buffer) };
    }
    const row = await this.prisma.reimbursementRequest.create({ data: { workspaceId: currentWorkspaceId(), employeeId: employee.id, ...input, ...receipt }, select: SELECT });
    await this.notifications.notify({
      userIds: await this.notifications.peopleWithAccess("PAYROLL", "EDIT", null),
      actorId: user.id,
      type: "REIMBURSEMENT_REQUEST",
      data: { by: employeeRef(employee).name, title: input.description },
      link: "/admin/hr/payroll/reimbursements",
    });
    return { ...this.view(user, row), canDecide: false };
  }

  /** The employee takes back a request nobody decided yet. */
  async cancel(user: AuthUser, id: string): Promise<void> {
    const employee = await this.me(user);
    const { count } = await this.prisma.reimbursementRequest.updateMany({ where: { id, employeeId: employee.id, status: "PENDING" }, data: { status: "CANCELLED" } });
    if (count) return;
    if (await this.prisma.reimbursementRequest.count({ where: { id, employeeId: employee.id } })) throw bad("status", "This request was already decided.", "alreadyDecided");
    throw notFound("Reimbursement");
  }

  async list(user: AuthUser, { view }: z.output<typeof reimbursementListQuerySchema>): Promise<Reimbursement[]> {
    const where: Prisma.ReimbursementRequestWhereInput =
      view === "pending" ? { status: "PENDING" } : view === "topay" ? { status: "APPROVED", OR: [{ payslipId: null }, { payslip: { payRun: { status: { not: "FINALIZED" } } } }] } : {};
    const rows = await this.prisma.reimbursementRequest.findMany({ where, orderBy: { createdAt: view === "all" ? "desc" : "asc" }, take: 200, select: SELECT });
    return rows.map((row) => this.view(user, row));
  }

  async decide(user: AuthUser, id: string, input: z.output<typeof reimbursementDecisionSchema>): Promise<Reimbursement> {
    const row = await this.prisma.reimbursementRequest.findUnique({ where: { id }, select: SELECT });
    if (!row) throw notFound("Reimbursement");
    if (row.employee.userId === user.id && user.role !== "ADMIN") throw new ForbiddenException("Someone else must decide your own request.");
    // Only while still pending: two people deciding at once, or the employee cancelling, cannot overwrite each other.
    const { count } = await this.prisma.reimbursementRequest.updateMany({
      where: { id, status: "PENDING" },
      data: { status: input.status, decisionNote: input.note, decidedById: user.id, decidedByName: user.name, decidedAt: new Date() },
    });
    if (count === 0) throw bad("status", "This request was already decided.", "alreadyDecided");
    await this.audit.log(user, "reimbursement.decided", { employeeId: row.employee.id, details: { status: input.status, title: row.description } });
    await this.notifications.notify({ userIds: [row.employee.userId], actorId: user.id, type: "REIMBURSEMENT_DECIDED", data: { title: row.description, status: input.status }, link: "/admin/my-hr?view=pay" });
    return this.view(user, await this.prisma.reimbursementRequest.findUniqueOrThrow({ where: { id }, select: SELECT }));
  }

  /** The receipt, for Payroll or the person who asked. */
  async receipt(user: AuthUser, id: string): Promise<{ fileName: string; mimeType: string; data: Buffer }> {
    const row = await this.prisma.reimbursementRequest.findUnique({ where: { id }, select: { receipt: true, receiptMime: true, receiptName: true, employee: { select: { userId: true } } } });
    if (!row?.receipt || (row.employee.userId !== user.id && !hasPayroll(user, "VIEW"))) throw notFound("Receipt");
    return { fileName: row.receiptName ?? "receipt", mimeType: row.receiptMime!, data: Buffer.from(row.receipt) };
  }

  // ---- For pay runs ----

  /** Approved requests no other run carries. */
  async toPay(employeeIds: string[], payRunId: string): Promise<Array<{ id: string; employeeId: string; amount: number; description: string }>> {
    const rows = await this.prisma.reimbursementRequest.findMany({
      where: { employeeId: { in: employeeIds }, status: "APPROVED", OR: [{ payslipId: null }, { payslip: { payRunId } }] },
      orderBy: { createdAt: "asc" },
      select: { id: true, employeeId: true, amount: true, description: true },
    });
    return rows.map((row) => ({ ...row, amount: decimal(row.amount) }));
  }

  private async onPayslips(payRunId: string) {
    const slips = await this.prisma.payslip.findMany({ where: { payRunId }, select: { id: true, lines: true } });
    return slips.map((s) => ({ id: s.id, expenses: linesOf(s.lines).flatMap((l) => (l.expenseId ? [l.expenseId] : [])) }));
  }

  /** Ties each request to the payslip that has its line, and frees those whose line was removed. */
  async link(payRunId: string): Promise<void> {
    const slips = await this.onPayslips(payRunId);
    await this.prisma.reimbursementRequest.updateMany({ where: { payslip: { payRunId }, id: { notIn: slips.flatMap((s) => s.expenses) } }, data: { payslipId: null } });
    for (const s of slips) if (s.expenses.length) await this.prisma.reimbursementRequest.updateMany({ where: { id: { in: s.expenses }, payslipId: null }, data: { payslipId: s.id } });
  }

  /** Whether every reimbursement line of the run is this run's to pay (two runs made at the same moment may both have it). */
  async linked(payRunId: string): Promise<boolean> {
    for (const s of await this.onPayslips(payRunId)) {
      if (s.expenses.length && (await this.prisma.reimbursementRequest.count({ where: { id: { in: s.expenses }, payslipId: s.id, status: "APPROVED" } })) !== s.expenses.length) return false;
    }
    return true;
  }
}
