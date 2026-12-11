import { BadRequestException, NotFoundException } from "@nestjs/common";
import type { ApiErrorBody } from "@kouland/contracts";
import type { PrismaService } from "../prisma/prisma.service";
import { enterWorkspace, runInWorkspace, runUnscoped } from "./context";

/**
 * Public routes (website forms, webhooks) have no signed-in member: they choose the workspace from the record the
 * request is about, then every query of the request is limited to it.
 */

/** The workspace website requests about no particular platform go to. */
export async function primaryWorkspaceId(prisma: PrismaService): Promise<string> {
  const row = await prisma.workspace.findFirst({
    where: { isArchived: false },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  if (!row) throw new Error("There is no workspace yet: run the create-admin command.");
  return row.id;
}

export async function enterPrimaryWorkspace(prisma: PrismaService): Promise<string> {
  const id = await primaryWorkspaceId(prisma);
  enterWorkspace(id);
  return id;
}

/** Runs `fn` in the primary workspace (website requests about no particular platform). */
export async function inPrimaryWorkspace<T>(prisma: PrismaService, fn: () => Promise<T>): Promise<T> {
  return runInWorkspace(await primaryWorkspaceId(prisma), fn);
}

/** The workspace that owns the platform, or null when there is no such platform. */
export async function workspaceOfPlatform(prisma: PrismaService, platformId: string): Promise<string | null> {
  return workspaceOf(() => prisma.platform.findUnique({ where: { id: platformId }, select: { workspaceId: true } }));
}

/** Enters the workspace that owns the platform; 404 when there is no such platform. */
export async function enterWorkspaceOfPlatform(prisma: PrismaService, platformId: string): Promise<string> {
  const platform = await runUnscoped(() => prisma.platform.findUnique({ where: { id: platformId }, select: { workspaceId: true } }));
  if (!platform) throw new NotFoundException("Unknown platform.");
  enterWorkspace(platform.workspaceId);
  return platform.workspaceId;
}

/** The workspace of a record found across workspaces (`find` runs unscoped), or null when there is none. */
export async function workspaceOf(find: () => Promise<{ workspaceId: string } | null>): Promise<string | null> {
  const row = await runUnscoped(find);
  return row?.workspaceId ?? null;
}

/**
 * The workspace a website request goes to: the one that runs the platform the visitor chose, or the primary workspace
 * for "Other" (null). 400 when the platform does not exist, is inactive or belongs to an archived workspace.
 */
export async function workspaceForWebsite(prisma: PrismaService, platformId: string | null, field = "platformId"): Promise<string> {
  if (!platformId) return primaryWorkspaceId(prisma);
  const platform = await runUnscoped(() =>
    prisma.platform.findFirst({ where: { id: platformId, isActive: true, workspace: { isArchived: false } }, select: { workspaceId: true } }),
  );
  if (!platform) {
    const body: ApiErrorBody = { statusCode: 400, message: "This platform does not exist.", fieldErrors: { [field]: ["invalid"] } };
    throw new BadRequestException(body);
  }
  return platform.workspaceId;
}

/**
 * The CRM platform a careers "area" (the website's own list: host, route, … or "company") stands for: an active
 * platform whose address is the area, `kouland<area>` or `kouland-<area>`. Null ("company", or no such platform)
 * sends the application to the primary workspace.
 */
export async function platformOfCareersArea(prisma: PrismaService, area: string): Promise<string | null> {
  if (area === "company") return null;
  const platform = await runUnscoped(() =>
    prisma.platform.findFirst({
      where: { slug: { in: [area, `kouland${area}`, `kouland-${area}`] }, isActive: true, workspace: { isArchived: false } },
      select: { id: true },
    }),
  );
  return platform?.id ?? null;
}
