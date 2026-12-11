import { BadRequestException, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import {
  noAccess,
  PERMISSION_AREAS,
  type AccessMap,
  type ApiErrorBody,
  type InvitedUser,
  type PermissionArea,
  type LinkReceipt,
  type Ref,
  type User,
  createUserSchema,
  updateUserSchema,
} from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { LinkService } from "../auth/link.service";
import { isUniqueViolation, notFound, taken } from "../common/prisma-errors";
import { encryptSecret } from "../common/secrets";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";

const SELECT = {
  id: true,
  role: true,
  isActive: true,
  allPlatforms: true,
  createdAt: true,
  permissions: { select: { area: true, level: true } },
  platforms: { select: { platformId: true } },
  user: { select: { id: true, email: true, name: true, locale: true, phone: true, sipExtension: true, sipSecretEnc: true, lastLoginAt: true, passwordHash: true } },
} satisfies Prisma.WorkspaceMemberSelect;

type Row = Prisma.WorkspaceMemberGetPayload<{ select: typeof SELECT }>;

/** The password hash never leaves this function: only whether one exists. */
function toUser({ permissions, platforms, user, role, isActive, allPlatforms, createdAt }: Row, departmentIds: string[]): User {
  const access: AccessMap = noAccess();
  for (const permission of permissions) access[permission.area] = permission.level;
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role,
    isActive,
    allPlatforms,
    locale: user.locale === "fr" || user.locale === "es" ? user.locale : "en",
    phone: user.phone,
    sipExtension: user.sipExtension,
    hasSipPassword: Boolean(user.sipSecretEnc),
    access,
    platformIds: platforms.map((platform) => platform.platformId),
    departmentIds,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
    invitationPending: user.passwordHash === null,
  };
}

const badRequest = (field: string, code: string, message: string) => {
  const body: ApiErrorBody = { statusCode: 400, message, fieldErrors: { [field]: [code] } };
  return new BadRequestException(body);
};

/**
 * The current workspace's members, managed by its administrators. An account (email, password, name) is shared by
 * every workspace it belongs to; its role, access, platforms and departments are per workspace. Administrators
 * always have every area and platform; managers and employees have what is granted here, and changes apply on their
 * next request.
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly links: LinkService,
  ) {}

  async list(): Promise<User[]> {
    const rows = await this.prisma.workspaceMember.findMany({
      where: { workspaceId: currentWorkspaceId() },
      orderBy: [{ isActive: "desc" }, { user: { name: "asc" } }],
      select: SELECT,
    });
    const departments = await this.departmentsOf(rows.map((row) => row.user.id));
    return rows.map((row) => toUser(row, departments.get(row.user.id) ?? []));
  }

  /** Active members who can work in an area, e.g. for the "owner" of an opportunity. */
  async assignable(area: PermissionArea): Promise<Ref[]> {
    const rows = await this.prisma.workspaceMember.findMany({
      where: {
        workspaceId: currentWorkspaceId(),
        isActive: true,
        user: { isActive: true },
        OR: [{ role: "ADMIN" }, { permissions: { some: { area, level: { in: ["EDIT", "MANAGE"] } } } }],
      },
      orderBy: { user: { name: "asc" } },
      select: { user: { select: { id: true, name: true } } },
    });
    return rows.map((row) => row.user);
  }

  /**
   * Adds a person to the workspace. A new email gets an account without a password and an invitation to choose one;
   * an existing account is added at once and can switch to this workspace.
   */
  async create(actor: AuthUser, input: z.output<typeof createUserSchema>): Promise<InvitedUser> {
    await this.checkPlatforms(input.platformIds);
    await this.checkDepartments(input.departmentIds);
    const workspaceId = currentWorkspaceId();
    const isAdmin = input.role === "ADMIN";
    const existing = await this.prisma.user.findUnique({ where: { email: input.email }, select: { id: true, passwordHash: true } });
    if (existing) {
      const already = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: existing.id } } });
      if (already) throw taken("email", "This person is already in this workspace.");
    }
    try {
      const userId =
        existing?.id ?? (await this.prisma.user.create({ data: { email: input.email, name: input.name, locale: input.locale }, select: { id: true } })).id;
      const row = await this.prisma.workspaceMember.create({
        data: {
          workspaceId,
          userId,
          role: input.role,
          allPlatforms: isAdmin || input.allPlatforms,
          permissions: { create: isAdmin ? [] : permissionRows(input.access) },
          platforms: { create: isAdmin ? [] : input.platformIds.map((platformId) => ({ platformId })) },
        },
        select: SELECT,
      });
      const departmentIds = [...new Set(input.departmentIds)];
      if (departmentIds.length) await this.prisma.userDepartment.createMany({ data: departmentIds.map((departmentId) => ({ userId, departmentId })) });
      // Someone who already chose a password just opens the new workspace from the switcher.
      const invitation =
        existing?.passwordHash ? { emailSent: false, link: null } : await this.links.issue(userId, "INVITE", actor.id, workspaceId);
      return { user: toUser(row, departmentIds), invitation };
    } catch (error) {
      if (isUniqueViolation(error, "email")) throw taken("email", "An account with this email already exists.");
      throw error;
    }
  }

  async update(actor: AuthUser, id: string, input: z.output<typeof updateUserSchema>): Promise<User> {
    const workspaceId = currentWorkspaceId();
    const current = await this.prisma.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: id } }, select: SELECT });
    if (!current) throw notFound("Account");
    const role = input.role ?? current.role;
    const isActive = input.isActive ?? current.isActive;

    if (id === actor.id && !actor.isOwner && (role !== "ADMIN" || !isActive)) {
      throw badRequest("role", "ownAccount", "You cannot remove your own administrator access.");
    }
    if (current.role === "ADMIN" && current.isActive && (role !== "ADMIN" || !isActive) && !actor.isOwner) {
      const otherAdmins = await this.prisma.workspaceMember.count({ where: { workspaceId, role: "ADMIN", isActive: true, userId: { not: id } } });
      if (otherAdmins === 0) throw badRequest("role", "lastAdmin", "The workspace needs at least one active administrator.");
    }
    // A role change must not leave levels the new role cannot have (an employee cannot be given MANAGE).
    const access = input.access ?? (input.role ? toUser(current, []).access : undefined);
    if (access) {
      const parsed = updateUserSchema.safeParse({ role, access });
      if (!parsed.success) throw badRequest("access", "invalid", "This role cannot have this access level.");
    }
    if (input.platformIds) await this.checkPlatforms(input.platformIds);
    if (input.departmentIds) await this.checkDepartments(input.departmentIds);

    const isAdmin = role === "ADMIN";
    const memberId = current.id;
    const row = await this.saveUpdate(async () => this.prisma.$transaction(async (tx) => {
      if (access || isAdmin) {
        await tx.memberPermission.deleteMany({ where: { memberId } });
        if (!isAdmin && access) await tx.memberPermission.createMany({ data: permissionRows(access).map((p) => ({ ...p, memberId })) });
      }
      if (input.platformIds || isAdmin) {
        await tx.memberPlatform.deleteMany({ where: { memberId } });
        if (!isAdmin && input.platformIds) {
          await tx.memberPlatform.createMany({ data: input.platformIds.map((platformId) => ({ memberId, platformId })) });
        }
      }
      if (input.departmentIds) {
        // Only this workspace's departments: the person may be in other workspaces' departments too.
        await tx.userDepartment.deleteMany({ where: { userId: id, department: { workspaceId } } });
        await tx.userDepartment.createMany({ data: [...new Set(input.departmentIds)].map((departmentId) => ({ userId: id, departmentId })) });
      }
      if (input.name !== undefined || input.locale !== undefined || input.phone !== undefined || input.sipExtension !== undefined || input.sipPassword !== undefined) {
        await tx.user.update({
          where: { id },
          data: {
            name: input.name,
            locale: input.locale,
            phone: input.phone,
            sipExtension: input.sipExtension,
            // No extension: its password goes too.
            sipSecretEnc: input.sipExtension === null ? null : input.sipPassword !== undefined ? encryptSecret(input.sipPassword) : undefined,
          },
        });
      }
      return tx.workspaceMember.update({
        where: { id: memberId },
        data: { role, isActive, allPlatforms: isAdmin ? true : input.allPlatforms },
        select: SELECT,
      });
    }));
    const departments = await this.departmentsOf([id]);
    return toUser(row, departments.get(id) ?? []);
  }

  /**
   * Emails the person a new link: an invitation again while they have never chosen a password, otherwise a link to
   * choose a new password. Their current password keeps working until the link is used.
   */
  async sendLink(actor: AuthUser, id: string): Promise<LinkReceipt> {
    const workspaceId = currentWorkspaceId();
    const member = await this.prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: id } },
      select: { isActive: true, user: { select: { isActive: true, passwordHash: true } } },
    });
    if (!member) throw notFound("Account");
    if (!member.isActive || !member.user.isActive) throw badRequest("isActive", "inactive", "Reactivate the account before sending it a link.");
    return this.links.issue(id, member.user.passwordHash ? "RESET_PASSWORD" : "INVITE", actor.id, workspaceId);
  }

  /** Each account's departments in the current workspace. */
  private async departmentsOf(userIds: string[]): Promise<Map<string, string[]>> {
    const rows = await this.prisma.userDepartment.findMany({
      where: { userId: { in: userIds }, department: { workspaceId: currentWorkspaceId() } },
      select: { userId: true, departmentId: true },
    });
    const map = new Map<string, string[]>();
    for (const row of rows) map.set(row.userId, [...(map.get(row.userId) ?? []), row.departmentId]);
    return map;
  }

  private async checkPlatforms(ids: string[]): Promise<void> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    const found = await this.prisma.platform.count({ where: { id: { in: unique } } });
    if (found !== unique.length) throw badRequest("platformIds", "invalid", "One of the platforms does not exist.");
  }

  private async checkDepartments(ids: string[]): Promise<void> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return;
    const found = await this.prisma.department.count({ where: { id: { in: unique } } });
    if (found !== unique.length) throw badRequest("departmentIds", "invalid", "One of the departments does not exist.");
  }

  /** The extension is unique across accounts. */
  private async saveUpdate<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (isUniqueViolation(error, "sipExtension")) throw taken("sipExtension", "Another account already uses this extension.");
      throw error;
    }
  }
}

function permissionRows(access: AccessMap) {
  return PERMISSION_AREAS.flatMap((area) => (access[area] ? [{ area, level: access[area]! }] : []));
}
