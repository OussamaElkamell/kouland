import type { Prisma } from "@prisma/client";
import type { AccessLevel, PermissionArea } from "@kouland/contracts";
import { currentWorkspaceId } from "./context";

/** Accounts that are active members of the current workspace. */
export function workspaceMembers(extra: Prisma.WorkspaceMemberWhereInput = {}): Prisma.UserWhereInput {
  return { isActive: true, memberships: { some: { workspaceId: currentWorkspaceId(), isActive: true, ...extra } } };
}

/**
 * Accounts that are active members of the current workspace with at least one of `levels` on `area` (administrators
 * always qualify), e.g. who an opportunity can be assigned to or who is notified of a new ticket.
 */
export function membersWithAccess(area: PermissionArea, levels: AccessLevel[] = ["EDIT", "MANAGE"]): Prisma.UserWhereInput {
  return workspaceMembers({ OR: [{ role: "ADMIN" }, { permissions: { some: { area, level: { in: levels } } } }] });
}

/** The current workspace's administrators. */
export function workspaceAdmins(): Prisma.UserWhereInput {
  return workspaceMembers({ role: "ADMIN" });
}
