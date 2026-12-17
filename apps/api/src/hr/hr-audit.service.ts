import { Controller, Get, Injectable, Query } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { AUDIT_ACTIONS, auditQuerySchema, type AuditArea, type AuditEntry, type Page } from "@kouland/contracts";
import type { z } from "zod";
import { CurrentUser, type AuthUser } from "../auth/auth-user";
import { Crm, RequireAccess } from "../auth/crm.guard";
import { ZodValidationPipe } from "../common/zod-validation.pipe";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";
import { employeeRef, hasPayroll } from "./hr-common";

export type AuditAction = (typeof AUDIT_ACTIONS)[AuditArea][number];

/** The HR audit log: written by every HR service, never changed or deleted from the CRM. */
@Injectable()
export class HrAuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** `user` null: the system itself. Amounts and account numbers never go into `details`. */
  async log(
    user: Pick<AuthUser, "id" | "name"> | null,
    action: AuditAction,
    input: { employeeId?: string | null; details?: Record<string, unknown> } = {},
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    await tx.hrAuditLog.create({
      data: {
        workspaceId: currentWorkspaceId(),
        employeeId: input.employeeId ?? null,
        actorId: user?.id ?? null,
        actorName: user?.name ?? null,
        action,
        details: input.details as Prisma.InputJsonValue | undefined,
      },
    });
  }

  /** Newest first. Pay entries are left out for people without Payroll access. */
  async list(user: AuthUser, query: z.output<typeof auditQuerySchema>): Promise<Page<AuditEntry>> {
    const where: Prisma.HrAuditLogWhereInput = {
      AND: [
        hasPayroll(user, "VIEW") ? {} : { action: { notIn: [...AUDIT_ACTIONS.pay] } },
        query.area ? { action: { in: [...AUDIT_ACTIONS[query.area]] } } : {},
        query.employeeId ? { employeeId: query.employeeId } : {},
        query.from ? { createdAt: { gte: new Date(`${query.from}T00:00:00Z`) } } : {},
        query.to ? { createdAt: { lt: new Date(Date.parse(`${query.to}T00:00:00Z`) + 86_400_000) } } : {},
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.hrAuditLog.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (query.page - 1) * query.pageSize, take: query.pageSize }),
      this.prisma.hrAuditLog.count({ where }),
    ]);
    const ids = [...new Set(rows.flatMap((r) => (r.employeeId ? [r.employeeId] : [])))];
    const found = await this.prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, preferredName: true } });
    const employees = new Map(found.map((e) => [e.id, employeeRef(e)]));
    return {
      items: rows.map((row) => ({
        id: row.id,
        action: row.action,
        actor: row.actorName,
        employee: row.employeeId ? (employees.get(row.employeeId) ?? null) : null,
        details: row.details && typeof row.details === "object" && !Array.isArray(row.details) ? (row.details as Record<string, unknown>) : {},
        createdAt: row.createdAt.toISOString(),
      })),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}

@Controller("hr/audit")
@Crm()
export class HrAuditController {
  constructor(private readonly audit: HrAuditService) {}

  @Get()
  @RequireAccess("HR", "MANAGE")
  list(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(auditQuerySchema)) query: z.output<typeof auditQuerySchema>): Promise<Page<AuditEntry>> {
    return this.audit.list(user, query);
  }
}
