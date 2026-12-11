import { BadRequestException, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { ApiErrorBody, PhoneNumber, phoneNumberInputSchema } from "@kouland/contracts";
import type { z } from "zod";
import { isUniqueViolation, notFound, taken } from "../common/prisma-errors";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId, runUnscoped } from "../workspace/context";

const PLATFORM_REF = { id: true, name: true, slug: true, color: true, logoUrl: true } as const;

const NUMBER_SELECT = {
  id: true,
  number: true,
  label: true,
  isDefault: true,
  platformMode: true,
  platformPrompt: true,
  platforms: { where: { platform: { isActive: true } }, orderBy: { sortOrder: "asc" }, select: { platform: { select: PLATFORM_REF } } },
} satisfies Prisma.PhoneNumberSelect;

const toNumber = ({ platforms, ...row }: Prisma.PhoneNumberGetPayload<{ select: typeof NUMBER_SELECT }>): PhoneNumber => ({
  ...row,
  platforms: platforms.map((p) => p.platform),
});

/** A number called, as incoming calls see it. */
export interface Line {
  id: string;
  number: string;
  platformMode: PhoneNumber["platformMode"];
  platforms: Array<{ id: string; name: string }>;
  /** FreePBX: the recording that lists the platforms. */
  platformPrompt: string | null;
}

/** Digits and a leading "+" only, so "+1 (312) 555-0100" and "+13125550100" are the same number. */
export const normalizeNumber = (value: string) => value.replace(/[^\d+]/g, "");

/**
 * The workspace's phone numbers. A number belongs to one workspace (incoming calls and texts go to the workspace
 * that owns the number called), and to no platform (the main line), one, or several.
 */
@Injectable()
export class PhoneNumbersService {
  constructor(private readonly prisma: PrismaService) {}

  async list(): Promise<PhoneNumber[]> {
    const rows = await this.prisma.phoneNumber.findMany({ orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }], select: NUMBER_SELECT });
    return rows.map(toNumber);
  }

  async create(input: z.output<typeof phoneNumberInputSchema>): Promise<PhoneNumber> {
    await this.checkPlatforms(input.platformIds);
    const number = normalizeNumber(input.number);
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        // The first number is the default one.
        const isDefault = input.isDefault || (await tx.phoneNumber.count()) === 0;
        if (isDefault) await tx.phoneNumber.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
        const row = await tx.phoneNumber.create({
          data: {
            workspaceId: currentWorkspaceId(),
            number,
            label: input.label ?? null,
            isDefault,
            platformMode: input.platformMode,
            platformPrompt: input.platformPrompt,
            platforms: { create: input.platformIds.map((platformId, index) => ({ platformId, sortOrder: index })) },
          },
          select: { id: true },
        });
        return row.id;
      });
      return toNumber(await this.prisma.phoneNumber.findUniqueOrThrow({ where: { id }, select: NUMBER_SELECT }));
    } catch (error) {
      if (isUniqueViolation(error, "number")) throw taken("number", "This number is already set up, here or in another workspace.");
      throw error;
    }
  }

  async update(id: string, input: z.output<typeof phoneNumberInputSchema>): Promise<PhoneNumber> {
    const current = await this.prisma.phoneNumber.findUnique({ where: { id }, select: { id: true, isDefault: true } });
    if (!current) throw notFound("Phone number");
    await this.checkPlatforms(input.platformIds);
    try {
      await this.prisma.$transaction(async (tx) => {
        if (input.isDefault) await tx.phoneNumber.updateMany({ where: { isDefault: true, id: { not: id } }, data: { isDefault: false } });
        await tx.phoneNumberPlatform.deleteMany({ where: { phoneNumberId: id } });
        await tx.phoneNumber.update({
          where: { id },
          data: {
            number: normalizeNumber(input.number),
            label: input.label ?? null,
            // The default number stays the default until another one is chosen.
            isDefault: input.isDefault || current.isDefault,
            platformMode: input.platformMode,
            platformPrompt: input.platformPrompt,
            platforms: { create: input.platformIds.map((platformId, index) => ({ platformId, sortOrder: index })) },
          },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error, "number")) throw taken("number", "This number is already set up, here or in another workspace.");
      throw error;
    }
    return toNumber(await this.prisma.phoneNumber.findUniqueOrThrow({ where: { id }, select: NUMBER_SELECT }));
  }

  async remove(id: string): Promise<void> {
    const row = await this.prisma.phoneNumber.findUnique({ where: { id }, select: { isDefault: true } });
    if (!row) throw notFound("Phone number");
    await this.prisma.phoneNumber.delete({ where: { id } });
    if (row.isDefault) {
      const next = await this.prisma.phoneNumber.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true } });
      if (next) await this.prisma.phoneNumber.update({ where: { id: next.id }, data: { isDefault: true } });
    }
  }

  /** Every platform must be an active one of this workspace. */
  private async checkPlatforms(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const found = await this.prisma.platform.count({ where: { id: { in: ids }, isActive: true } });
    if (found !== new Set(ids).size) {
      const body: ApiErrorBody = { statusCode: 400, message: "A platform no longer exists.", fieldErrors: { platformIds: ["invalid"] } };
      throw new BadRequestException(body);
    }
  }

  // ---- Calls and texts ----

  /** The workspace that owns a number, across workspaces (archived ones excluded); null when it is not set up. */
  async workspaceOfNumber(number: string | null | undefined): Promise<string | null> {
    if (!number) return null;
    const row = await runUnscoped(() =>
      this.prisma.phoneNumber.findFirst({ where: { number: normalizeNumber(number), workspace: { isArchived: false } }, select: { workspaceId: true } }),
    );
    return row?.workspaceId ?? null;
  }

  /** The number called, in the current workspace, with its active platforms in menu order. */
  async line(number: string | null | undefined): Promise<Line | null> {
    if (!number) return null;
    const row = await this.prisma.phoneNumber.findFirst({
      where: { number: normalizeNumber(number) },
      select: {
        id: true,
        number: true,
        platformMode: true,
        platformPrompt: true,
        platforms: { where: { platform: { isActive: true } }, orderBy: { sortOrder: "asc" }, select: { platform: { select: { id: true, name: true } } } },
      },
    });
    return row ? { ...row, platforms: row.platforms.map((p) => p.platform) } : null;
  }

  /**
   * The number an outgoing call or text shows: the one linked to the platform (a number of that platform alone
   * first), else the workspace's default number, else `fallback` (the server's single number).
   */
  async outgoing(platformId: string | null, fallback: string | null): Promise<{ number: string | null; platformId: string | null }> {
    if (platformId) {
      const numbers = await this.prisma.phoneNumber.findMany({
        where: { platforms: { some: { platformId } } },
        select: { number: true, _count: { select: { platforms: true } } },
        orderBy: { createdAt: "asc" },
      });
      const best = numbers.sort((a, b) => a._count.platforms - b._count.platforms)[0];
      if (best) return { number: best.number, platformId };
    }
    const fallbackRow = await this.prisma.phoneNumber.findFirst({ orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }], select: { number: true } });
    return { number: fallbackRow?.number ?? fallback, platformId };
  }

  /** The platform a call or text to a customer is about: the one chosen, else the customer's only platform. */
  async platformFor(customerId: string | null, chosen: string | null | undefined): Promise<string | null> {
    if (chosen) {
      const platform = await this.prisma.platform.findFirst({ where: { id: chosen, isActive: true }, select: { id: true } });
      if (!platform) {
        const body: ApiErrorBody = { statusCode: 400, message: "This platform no longer exists.", fieldErrors: { platformId: ["invalid"] } };
        throw new BadRequestException(body);
      }
      return platform.id;
    }
    if (!customerId) return null;
    const platforms = await this.prisma.customerPlatform.findMany({ where: { customerId, platform: { isActive: true } }, select: { platformId: true }, take: 2 });
    return platforms.length === 1 ? platforms[0]!.platformId : null;
  }

  /** The caller's platforms among the line's (RECOGNIZE): the customer's own platforms. */
  async customerPlatforms(customerId: string): Promise<string[]> {
    const rows = await this.prisma.customerPlatform.findMany({ where: { customerId }, select: { platformId: true } });
    return rows.map((r) => r.platformId);
  }
}
