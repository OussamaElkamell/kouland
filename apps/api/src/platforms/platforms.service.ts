import { Injectable, Logger } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { createPlatformSchema, updatePlatformSchema, type Platform } from "@kouland/contracts";
import type { z } from "zod";
import { platformScope, type AuthUser } from "../auth/auth-user";
import { isUniqueViolation, notFound, taken } from "../common/prisma-errors";
import { PrismaService } from "../prisma/prisma.service";
import { findWebsiteLogo } from "./website-logo";
import { currentWorkspaceId } from "../workspace/context";

/** Websites are looked at again for a new logo after a week. */
const LOGO_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

const SELECT = {
  id: true,
  name: true,
  slug: true,
  description: true,
  websiteUrl: true,
  logoUrl: true,
  logoCheckedAt: true,
  color: true,
  isActive: true,
  sortOrder: true,
  createdAt: true,
  _count: { select: { customers: true, opportunities: true } },
} satisfies Prisma.PlatformSelect;

type Row = Prisma.PlatformGetPayload<{ select: typeof SELECT }>;

const toPlatform = ({ _count, createdAt, logoCheckedAt: _checked, ...row }: Row): Platform => ({
  ...row,
  customerCount: _count.customers,
  opportunityCount: _count.opportunities,
  createdAt: createdAt.toISOString(),
});

/** The configured platform sections. Nothing in the CRM depends on a platform's name. */
@Injectable()
export class PlatformsService {
  private readonly logger = new Logger(PlatformsService.name);
  /** Platforms whose website is being looked at, so a burst of page loads starts one lookup each. */
  private readonly lookingUp = new Set<string>();

  constructor(private readonly prisma: PrismaService) {}

  /** Platforms the account may see. Inactive ones are listed for administrators (to reactivate them) only. */
  async list(user: AuthUser, includeInactive: boolean): Promise<Platform[]> {
    const scope = platformScope(user);
    const rows = await this.prisma.platform.findMany({
      where: {
        ...(includeInactive && user.role === "ADMIN" ? {} : { isActive: true }),
        ...(scope ? { id: { in: scope } } : {}),
      },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: SELECT,
    });
    this.refreshStaleLogos(rows);
    return rows.map(toPlatform);
  }

  /**
   * Logos not looked for yet (or a week ago) are found in the background and show on the next page load. Called
   * when platforms are listed and when the session loads (the sidebar), so it does not wait for someone to open
   * the platform settings.
   */
  refreshStaleLogos(rows: { id: string; websiteUrl: string | null; logoCheckedAt: Date | null }[]): void {
    for (const row of rows) {
      if (row.websiteUrl && (!row.logoCheckedAt || Date.now() - row.logoCheckedAt.getTime() > LOGO_REFRESH_MS)) void this.refreshLogo(row.id, row.websiteUrl);
    }
  }

  async create(input: z.output<typeof createPlatformSchema>): Promise<Platform> {
    let row: Row;
    try {
      row = await this.prisma.platform.create({ data: { ...input, workspaceId: currentWorkspaceId() }, select: SELECT });
    } catch (error) {
      throw this.uniqueError(error);
    }
    return toPlatform(row.websiteUrl ? ((await this.refreshLogo(row.id, row.websiteUrl)) ?? row) : row);
  }

  async update(id: string, input: z.output<typeof updatePlatformSchema>): Promise<Platform> {
    const before = await this.prisma.platform.findUnique({ where: { id }, select: { websiteUrl: true } });
    if (!before) throw notFound("Platform");
    // A new website address means a new logo: the old one is dropped, then looked for again.
    const websiteChanged = input.websiteUrl !== undefined && input.websiteUrl !== before.websiteUrl;
    let row: Row;
    try {
      row = await this.prisma.platform.update({
        where: { id },
        data: { ...input, ...(websiteChanged ? { logoUrl: null, logoCheckedAt: null } : {}) },
        select: SELECT,
      });
    } catch (error) {
      throw this.uniqueError(error);
    }
    return toPlatform(websiteChanged && row.websiteUrl ? ((await this.refreshLogo(id, row.websiteUrl)) ?? row) : row);
  }

  /** Looks at the platform's website for its logo and saves what was found (or that there was none). */
  private async refreshLogo(id: string, websiteUrl: string): Promise<Row | null> {
    if (this.lookingUp.has(id)) return null;
    this.lookingUp.add(id);
    try {
      const logoUrl = await findWebsiteLogo(websiteUrl);
      // Saved only if the address did not change meanwhile.
      const { count } = await this.prisma.platform.updateMany({ where: { id, websiteUrl }, data: { logoUrl, logoCheckedAt: new Date() } });
      return count ? await this.prisma.platform.findUnique({ where: { id }, select: SELECT }) : null;
    } catch (error) {
      this.logger.warn(`Could not look for the logo of platform ${id}: ${String(error)}`);
      return null;
    } finally {
      this.lookingUp.delete(id);
    }
  }

  private uniqueError(error: unknown): unknown {
    if (isUniqueViolation(error, "name")) return taken("name", "A platform with this name already exists.");
    if (isUniqueViolation(error, "slug")) return taken("slug", "A platform with this address already exists.");
    return error;
  }
}
