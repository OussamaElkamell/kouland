import { Prisma, type Workspace as WorkspaceRow } from "@prisma/client";
import { ONBOARDING_STEPS, onboardingStepSchema, type CurrentWorkspace, type OnboardingStep, type WorkspaceRef } from "@kouland/contracts";
import type { AuthUser } from "../auth/auth-user";
import type { PrismaService } from "../prisma/prisma.service";

/**
 * How workspaces are shown to the signed-in account. Kept apart from WorkspacesService (which sends invitations
 * through LinkService), so sign-in can use them without an import loop.
 */

/** Setup steps done or skipped; null (or not a list) means the setup is finished. */
export function stepsDone(onboarding: Prisma.JsonValue | null): OnboardingStep[] | null {
  if (!Array.isArray(onboarding)) return null;
  return onboarding.flatMap((step) => {
    const parsed = onboardingStepSchema.safeParse(step);
    return parsed.success ? [parsed.data] : [];
  });
}

export function stepsLeft(onboarding: Prisma.JsonValue | null): OnboardingStep[] {
  const done = stepsDone(onboarding);
  return done === null ? [] : ONBOARDING_STEPS.filter((step) => !done.includes(step));
}

export function currentWorkspace(row: WorkspaceRow): CurrentWorkspace {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    timeZone: row.timeZone,
    currency: row.currency,
    legalName: row.legalName,
    isPrimary: row.isPrimary,
    onboardingLeft: stepsLeft(row.onboarding),
  };
}

/**
 * The workspaces an account can open, for the switcher: its active memberships, and every workspace for owners.
 * A function (not only a method) so sign-in can use it without depending on WorkspacesService.
 */
export async function openableWorkspaces(prisma: PrismaService, user: Pick<AuthUser, "id" | "isOwner">): Promise<WorkspaceRef[]> {
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId: user.id, isActive: true, workspace: { isArchived: false } },
    select: { role: true, workspace: { select: { id: true, name: true, slug: true } } },
  });
  const refs = new Map<string, WorkspaceRef>(memberships.map((m) => [m.workspace.id, { ...m.workspace, role: m.role }]));
  if (user.isOwner) {
    const all = await prisma.workspace.findMany({ where: { isArchived: false }, select: { id: true, name: true, slug: true } });
    for (const workspace of all) refs.set(workspace.id, { ...workspace, role: "ADMIN" });
  }
  return [...refs.values()].sort((a, b) => a.name.localeCompare(b.name));
}

