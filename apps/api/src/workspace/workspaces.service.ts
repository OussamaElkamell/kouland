import { BadRequestException, Injectable } from "@nestjs/common";
import { Prisma, type Workspace as WorkspaceRow } from "@prisma/client";
import {
  ONBOARDING_STEPS,
  onboardingStepSchema,
  type ApiErrorBody,
  type CreatedWorkspace,
  type CurrentWorkspace,
  type OnboardingStep,
  type Workspace,
  type WorkspaceRef,
  createWorkspaceSchema,
  updateWorkspaceSchema,
} from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { LinkService } from "../auth/link.service";
import { isUniqueViolation, notFound, taken } from "../common/prisma-errors";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspace, openableWorkspaces, stepsDone, stepsLeft } from "./workspace-views";

const LIST_SELECT = {
  id: true,
  name: true,
  slug: true,
  legalName: true,
  timeZone: true,
  currency: true,
  isPrimary: true,
  isArchived: true,
  onboarding: true,
  createdAt: true,
  _count: { select: { members: { where: { isActive: true } }, customers: true, platforms: { where: { isActive: true } } } },
} satisfies Prisma.WorkspaceSelect;

function toWorkspace({ _count, onboarding, createdAt, ...row }: Prisma.WorkspaceGetPayload<{ select: typeof LIST_SELECT }>): Workspace {
  return {
    ...row,
    members: _count.members,
    customers: _count.customers,
    platforms: _count.platforms,
    onboardingLeft: stepsLeft(onboarding),
    createdAt: createdAt.toISOString(),
  };
}

const badRequest = (field: string, code: string, message: string) => {
  const body: ApiErrorBody = { statusCode: 400, message, fieldErrors: { [field]: [code] } };
  return new BadRequestException(body);
};

/**
 * Workspaces: separate businesses in one account. Owners create, rename and archive them; each workspace's
 * administrators change its own details and go through its first-time setup.
 */
@Injectable()
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly links: LinkService,
  ) {}

  /** The workspaces the account can open, for the switcher: its memberships, and every workspace for owners. */
  openable(user: Pick<AuthUser, "id" | "isOwner">): Promise<WorkspaceRef[]> {
    return openableWorkspaces(this.prisma, user);
  }

  // ---- Owners ----

  async list(): Promise<Workspace[]> {
    const rows = await this.prisma.workspace.findMany({ orderBy: [{ isArchived: "asc" }, { isPrimary: "desc" }, { name: "asc" }], select: LIST_SELECT });
    return rows.map(toWorkspace);
  }

  /**
   * Creates a workspace. With `adminEmail` that person administers it (invited by email when they have no account
   * yet); without, the owner is its administrator. Its first-time setup starts on the administrator's first visit.
   */
  async create(owner: AuthUser, input: z.output<typeof createWorkspaceSchema>): Promise<CreatedWorkspace> {
    let workspace: { id: string };
    try {
      workspace = await this.prisma.workspace.create({
        data: { name: input.name, slug: input.slug, legalName: input.legalName, timeZone: input.timeZone, currency: input.currency, onboarding: [] },
        select: { id: true },
      });
    } catch (error) {
      if (isUniqueViolation(error, "slug")) throw taken("slug", "Another workspace already uses this address.");
      throw error;
    }

    let invitation: CreatedWorkspace["invitation"] = null;
    if (input.adminEmail) {
      const existing = await this.prisma.user.findUnique({ where: { email: input.adminEmail }, select: { id: true, passwordHash: true } });
      const userId =
        existing?.id ??
        (await this.prisma.user.create({ data: { email: input.adminEmail, name: input.adminName ?? input.adminEmail.split("@")[0]!, locale: owner.locale }, select: { id: true } })).id;
      await this.prisma.workspaceMember.create({ data: { workspaceId: workspace.id, userId, role: "ADMIN", allPlatforms: true } });
      invitation = existing?.passwordHash ? { emailSent: false, link: null } : await this.links.issue(userId, "INVITE", owner.id, workspace.id);
    } else {
      await this.prisma.workspaceMember.create({ data: { workspaceId: workspace.id, userId: owner.id, role: "ADMIN", allPlatforms: true } });
    }
    const row = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspace.id }, select: LIST_SELECT });
    return { workspace: toWorkspace(row), invitation };
  }

  /** Owners: rename, archive or restore a workspace, or make it the primary one (website requests about no platform). */
  async update(id: string, input: z.output<typeof updateWorkspaceSchema>): Promise<Workspace> {
    const current = await this.prisma.workspace.findUnique({ where: { id }, select: { isPrimary: true } });
    if (!current) throw notFound("Workspace");
    if (input.isArchived && current.isPrimary) throw badRequest("isArchived", "primary", "Choose another primary workspace before archiving this one.");
    if (input.isPrimary && input.isArchived) throw badRequest("isPrimary", "archived", "An archived workspace cannot be the primary one.");
    try {
      await this.prisma.$transaction([
        ...(input.isPrimary ? [this.prisma.workspace.updateMany({ where: { id: { not: id } }, data: { isPrimary: false } })] : []),
        this.prisma.workspace.update({
          where: { id },
          data: {
            name: input.name,
            legalName: input.legalName,
            timeZone: input.timeZone,
            currency: input.currency,
            slug: input.slug,
            isArchived: input.isArchived,
            isPrimary: input.isPrimary,
          },
        }),
      ]);
    } catch (error) {
      if (isUniqueViolation(error, "slug")) throw taken("slug", "Another workspace already uses this address.");
      throw error;
    }
    const row = await this.prisma.workspace.findUniqueOrThrow({ where: { id }, select: LIST_SELECT });
    return toWorkspace(row);
  }

  // ---- The current workspace (its administrators) ----

  async current(workspaceId: string): Promise<CurrentWorkspace> {
    return currentWorkspace(await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId } }));
  }

  /** Administrators change their workspace's details; archiving and the primary workspace stay with owners. */
  async updateCurrent(workspaceId: string, input: z.output<typeof updateWorkspaceSchema>): Promise<CurrentWorkspace> {
    const { isArchived: _archived, isPrimary: _primary, ...details } = input;
    try {
      const row = await this.prisma.workspace.update({ where: { id: workspaceId }, data: details });
      return currentWorkspace(row);
    } catch (error) {
      if (isUniqueViolation(error, "slug")) throw taken("slug", "Another workspace already uses this address.");
      throw error;
    }
  }

  /** Marks a setup step done or skipped; when none is left the setup is finished. */
  async completeStep(workspaceId: string, step: OnboardingStep): Promise<CurrentWorkspace> {
    const row = await this.prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { onboarding: true } });
    const done = stepsDone(row.onboarding);
    if (done === null) return this.current(workspaceId);
    const next = [...new Set([...done, step])];
    const finished = ONBOARDING_STEPS.every((s) => next.includes(s));
    const updated = await this.prisma.workspace.update({
      where: { id: workspaceId },
      data: { onboarding: finished ? Prisma.DbNull : next },
    });
    return currentWorkspace(updated);
  }
}
