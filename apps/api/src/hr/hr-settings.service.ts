import { ForbiddenException, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { type HrSettings, type ScheduleDay, type WorkSchedule, type workScheduleInputSchema } from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { isUniqueViolation, notFound, taken } from "../common/prisma-errors";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";
import { HrAuditService } from "./hr-audit.service";
import { bad, hasHr } from "./hr-common";
import { HR_SETTINGS_KEY, readHrSettings } from "./hr-settings.read";

const SCHEDULE_SELECT = {
  id: true,
  name: true,
  timeZone: true,
  days: true,
  graceMinutes: true,
  isActive: true,
  _count: { select: { employees: { where: { status: { not: "TERMINATED" } } } } },
} satisfies Prisma.WorkScheduleSelect;

const toSchedule = ({ _count, days, ...row }: Prisma.WorkScheduleGetPayload<{ select: typeof SCHEDULE_SELECT }>): WorkSchedule => ({
  ...row,
  days: (days as unknown as ScheduleDay[]).slice().sort((a, b) => a.day - b.day),
  employeeCount: _count.employees,
});

/** True for a time zone the server knows (IANA name such as America/Chicago). */
function validTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** HR settings of the workspace (numbers, company details, notifications, retention, privacy notice) and its work schedules. */
@Injectable()
export class HrSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: HrAuditService,
  ) {}

  get(): Promise<HrSettings> {
    return readHrSettings(this.prisma);
  }

  /** HR edit; how long photos and documents are kept needs HR manage, because what is past it is deleted for good. */
  async update(user: AuthUser, input: HrSettings): Promise<HrSettings> {
    const before = await this.get();
    const retention = before.photoRetentionDays !== input.photoRetentionDays || before.documentRetentionYears !== input.documentRetentionYears;
    if (retention && !hasHr(user, "MANAGE")) throw new ForbiddenException("Changing how long files are kept needs full HR access.");
    const next = { ...input, privacyNoticeVersion: before.privacyNoticeVersion + (input.privacyNotice === before.privacyNotice ? 0 : 1) };
    const changed = (Object.keys(next) as Array<keyof HrSettings>).filter((key) => key !== "privacyNoticeVersion" && JSON.stringify(next[key]) !== JSON.stringify(before[key]));
    if (changed.length === 0) return before;
    const workspaceId = currentWorkspaceId();
    const value = JSON.stringify(next);
    await this.prisma.setting.upsert({ where: { workspaceId_key: { workspaceId, key: HR_SETTINGS_KEY } }, create: { workspaceId, key: HR_SETTINGS_KEY, value }, update: { value } });
    await this.audit.log(user, "settings.updated", {
      details: { changed, ...(retention ? { photoRetentionDays: next.photoRetentionDays, documentRetentionYears: next.documentRetentionYears } : {}) },
    });
    return this.get();
  }

  async schedules(includeInactive: boolean): Promise<WorkSchedule[]> {
    const rows = await this.prisma.workSchedule.findMany({ where: includeInactive ? {} : { isActive: true }, orderBy: { name: "asc" }, select: SCHEDULE_SELECT });
    return rows.map(toSchedule);
  }

  async saveSchedule(id: string | null, input: z.output<typeof workScheduleInputSchema>): Promise<WorkSchedule> {
    if (input.timeZone && !validTimeZone(input.timeZone)) throw bad("timeZone", "This time zone is not known.");
    if (id && !(await this.prisma.workSchedule.count({ where: { id } }))) throw notFound("Schedule");
    const data = { name: input.name, timeZone: input.timeZone, days: input.days as unknown as Prisma.InputJsonValue, graceMinutes: input.graceMinutes, isActive: input.isActive };
    try {
      const row = id
        ? await this.prisma.workSchedule.update({ where: { id }, data, select: SCHEDULE_SELECT })
        : await this.prisma.workSchedule.create({ data: { ...data, workspaceId: currentWorkspaceId() }, select: SCHEDULE_SELECT });
      return toSchedule(row);
    } catch (error) {
      if (isUniqueViolation(error, "name")) throw taken("name", "A schedule with this name already exists.");
      throw error;
    }
  }

  /** Deletes a schedule nobody uses; one in use is deactivated instead. */
  async removeSchedule(id: string): Promise<void> {
    const row = await this.prisma.workSchedule.findUnique({ where: { id }, select: { _count: { select: { employees: true } } } });
    if (!row) throw notFound("Schedule");
    if (row._count.employees > 0) throw bad("id", "Employees use this schedule: move them to another one or deactivate it.", "inUse");
    await this.prisma.workSchedule.delete({ where: { id } });
  }
}
