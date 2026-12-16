import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { Announcement, announcementInputSchema } from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { notFound } from "../common/prisma-errors";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";
import { bad } from "./hr-common";

const SELECT = { id: true, title: true, body: true, department: { select: { id: true, name: true } }, isPinned: true, expiresOn: true, createdByName: true, createdAt: true } satisfies Prisma.AnnouncementSelect;
const ORDER = [{ isPinned: "desc" }, { createdAt: "desc" }] satisfies Prisma.AnnouncementOrderByWithRelationInput[];

/** News from HR (HR edit), shown on My HR to every employee or to one department. */
@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Today in the workspace's time zone. */
  private async today(): Promise<string> {
    const { timeZone } = await this.prisma.workspace.findUniqueOrThrow({ where: { id: currentWorkspaceId() }, select: { timeZone: true } });
    return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  }

  private view({ createdByName, createdAt, ...row }: Prisma.AnnouncementGetPayload<{ select: typeof SELECT }>, today: string): Announcement {
    return { ...row, expired: row.expiresOn !== null && row.expiresOn < today, createdBy: createdByName, createdAt: createdAt.toISOString() };
  }

  async list(): Promise<Announcement[]> {
    const today = await this.today();
    const rows = await this.prisma.announcement.findMany({ orderBy: ORDER, take: 200, select: SELECT });
    return rows.map((row) => this.view(row, today));
  }

  async mine(user: AuthUser): Promise<Announcement[]> {
    const employee = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: { departmentId: true } });
    if (!employee) return [];
    const today = await this.today();
    const rows = await this.prisma.announcement.findMany({
      where: { AND: [{ OR: [{ departmentId: null }, ...(employee.departmentId ? [{ departmentId: employee.departmentId }] : [])] }, { OR: [{ expiresOn: null }, { expiresOn: { gte: today } }] }] },
      orderBy: ORDER,
      take: 30,
      select: SELECT,
    });
    return rows.map((row) => this.view(row, today));
  }

  private async check(input: z.output<typeof announcementInputSchema>): Promise<void> {
    if (input.departmentId && !(await this.prisma.department.count({ where: { id: input.departmentId } }))) throw bad("departmentId", "This department does not exist.");
  }

  async create(user: AuthUser, input: z.output<typeof announcementInputSchema>): Promise<Announcement> {
    await this.check(input);
    const row = await this.prisma.announcement.create({ data: { ...input, workspaceId: currentWorkspaceId(), createdByName: user.name }, select: SELECT });
    const view = this.view(row, await this.today());
    if (!view.expired) {
      const people = await this.prisma.employee.findMany({ where: { status: { not: "TERMINATED" }, userId: { not: null }, ...(input.departmentId ? { departmentId: input.departmentId } : {}) }, select: { userId: true } });
      await this.notifications.notify({ userIds: people.map((p) => p.userId), actorId: user.id, type: "ANNOUNCEMENT", data: { title: input.title }, link: "/admin/my-hr" });
    }
    return view;
  }

  async update(id: string, input: z.output<typeof announcementInputSchema>): Promise<Announcement> {
    await this.check(input);
    if (!(await this.prisma.announcement.count({ where: { id } }))) throw notFound("Announcement");
    return this.view(await this.prisma.announcement.update({ where: { id }, data: input, select: SELECT }), await this.today());
  }

  async remove(id: string): Promise<void> {
    const { count } = await this.prisma.announcement.deleteMany({ where: { id } });
    if (count === 0) throw notFound("Announcement");
  }
}
