import { BadRequestException, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import type { Response } from "express";
import { enterWorkspace } from "../workspace/context";
import { crmLocaleSchema, type ApiErrorBody, type ChangePassword, type SessionUser, type UpdateProfileInput } from "@kouland/contracts";
import { PlatformsService } from "../platforms/platforms.service";
import { PrismaService } from "../prisma/prisma.service";
import { platformScope, type Account, type AuthUser } from "./auth-user";
import { dummyPasswordHash, hashPassword, verifyPassword } from "./password";
import { SessionService } from "./session.service";
import { currentWorkspace, openableWorkspaces } from "../workspace/workspace-views";

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly platformsService: PlatformsService,
  ) {}

  /** The account for these credentials, or a 401 that does not say which part was wrong. */
  async checkCredentials(email: string, password: string): Promise<{ id: string }> {
    const user = await this.prisma.user.findUnique({ where: { email }, select: { id: true, passwordHash: true, isActive: true } });
    const valid = await verifyPassword(password, user?.passwordHash ?? (await dummyPasswordHash()));
    if (!user || !valid || !user.isActive) throw new UnauthorizedException("Wrong email or password.");
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    return { id: user.id };
  }

  /**
   * After signing in (password or link): the account in the tab's workspace, or its last one. An account that may
   * open no workspace is signed out again.
   */
  async signedIn(account: Account, wanted: string | null, response: Response): Promise<SessionUser> {
    const user = (wanted ? await this.sessions.inWorkspace(account, wanted) : null) ?? (await this.sessions.inWorkspace(account, null));
    if (!user) {
      await this.sessions.destroy(account.sessionId, response);
      throw new ForbiddenException("You do not have access to any workspace.");
    }
    enterWorkspace(user.workspaceId);
    return this.me(user);
  }

  /** The signed-in account in its workspace, with the platforms it may work on and every workspace it can open. */
  async me(user: AuthUser): Promise<SessionUser> {
    const scope = platformScope(user);
    const rows = await this.prisma.platform.findMany({
      where: { isActive: true, ...(scope ? { id: { in: scope } } : {}) },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, slug: true, color: true, logoUrl: true, websiteUrl: true, logoCheckedAt: true },
    });
    // The sidebar shows these: start looking for missing logos now rather than when someone opens the settings.
    this.platformsService.refreshStaleLogos(rows);
    const platforms = rows.map(({ websiteUrl: _website, logoCheckedAt: _checked, ...platform }) => platform);
    const [account, employee, workspace, workspaces] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: user.id }, select: { phone: true } }),
      this.prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } }),
      this.prisma.workspace.findUniqueOrThrow({ where: { id: user.workspaceId } }),
      openableWorkspaces(this.prisma, user),
    ]);
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      locale: crmLocaleSchema.catch("en").parse(user.locale),
      phone: account?.phone ?? null,
      access: user.access,
      allPlatforms: user.allPlatforms,
      platforms,
      employeeId: employee?.id ?? null,
      isOwner: user.isOwner,
      workspace: currentWorkspace(workspace),
      workspaces,
    };
  }

  async updateProfile(user: AuthUser, input: UpdateProfileInput): Promise<SessionUser> {
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { name: input.name, locale: input.locale, phone: input.phone },
      select: { name: true, locale: true },
    });
    return this.me({ ...user, ...updated });
  }

  /** Changes the account's password and signs out its other browsers. */
  async changePassword(user: AuthUser, input: ChangePassword): Promise<void> {
    const account = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
    if (!account.passwordHash || !(await verifyPassword(input.currentPassword, account.passwordHash))) {
      const body: ApiErrorBody = {
        statusCode: 400,
        message: "Your current password is not correct.",
        fieldErrors: { currentPassword: ["wrongPassword"] },
      };
      throw new BadRequestException(body);
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(input.newPassword) } });
    await this.sessions.destroyAllFor(user.id, user.sessionId);
  }
}
