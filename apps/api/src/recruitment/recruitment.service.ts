import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import {
  APPLICATION_STATUSES,
  OPEN_APPLICATION_STATUSES,
  type ApplicationDetail,
  type ApplicationEvent,
  type ApplicationList,
  type applicationListQuerySchema,
  type ApplicationStatus,
  type applicationNoteSchema,
  type updateApplicationSchema,
} from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { PrismaService } from "../prisma/prisma.service";

const SUMMARY_SELECT = {
  id: true,
  fullName: true,
  email: true,
  position: true,
  area: true,
  experienceLevel: true,
  city: true,
  country: true,
  status: true,
  createdAt: true,
  assignee: { select: { id: true, name: true } },
} satisfies Prisma.JobApplicationSelect;

const EVENT_SELECT = {
  id: true,
  type: true,
  body: true,
  data: true,
  createdAt: true,
  user: { select: { id: true, name: true } },
} satisfies Prisma.ApplicationEventSelect;

type SummaryRow = Prisma.JobApplicationGetPayload<{ select: typeof SUMMARY_SELECT }>;
type EventRow = Prisma.ApplicationEventGetPayload<{ select: typeof EVENT_SELECT }>;

// The form's own values (checked by the public form's schema when the application arrived).
const toSummary = (row: SummaryRow) => ({ ...row, createdAt: row.createdAt.toISOString() }) as ApplicationList["items"][number];
const toEvent = (row: EventRow): ApplicationEvent => ({ ...row, data: (row.data as Record<string, unknown> | null) ?? null, createdAt: row.createdAt.toISOString() });

/**
 * Recruitment: the job applications sent through the website's careers form, reviewed in the CRM. Each moves through
 * NEW → REVIEWING → INTERVIEW → OFFER → HIRED or REJECTED, may have a recruiter, and keeps a history of notes and
 * changes. Access is the RECRUITMENT area (CVs are personal data: nobody but administrators has it by default).
 */
@Injectable()
export class RecruitmentService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: AuthUser, query: z.output<typeof applicationListQuerySchema>): Promise<ApplicationList> {
    const where: Prisma.JobApplicationWhereInput = {
      AND: [
        query.status
          ? { status: query.status }
          : query.view === "open"
            ? { status: { in: [...OPEN_APPLICATION_STATUSES] } }
            : query.view === "closed"
              ? { status: { in: ["HIRED", "REJECTED"] } }
              : {},
        query.view === "mine" ? { assigneeId: user.id } : query.view === "unassigned" ? { assigneeId: null, status: { in: [...OPEN_APPLICATION_STATUSES] } } : {},
        query.area ? { area: query.area } : {},
        query.q
          ? {
              OR: [
                { fullName: { contains: query.q, mode: "insensitive" } },
                { email: { contains: query.q, mode: "insensitive" } },
                { position: { contains: query.q, mode: "insensitive" } },
                { skills: { contains: query.q, mode: "insensitive" } },
              ],
            }
          : {},
      ],
    };
    const [rows, total, groups] = await this.prisma.$transaction([
      this.prisma.jobApplication.findMany({ where, orderBy: { createdAt: "desc" }, skip: (query.page - 1) * query.pageSize, take: query.pageSize, select: SUMMARY_SELECT }),
      this.prisma.jobApplication.count({ where }),
      this.prisma.jobApplication.groupBy({ by: ["status"], orderBy: { status: "asc" }, _count: { _all: true } }),
    ]);
    const counts = Object.fromEntries(APPLICATION_STATUSES.map((status) => [status, 0])) as Record<ApplicationStatus, number>;
    for (const group of groups) counts[group.status] = (group._count as { _all: number })._all;
    return { items: rows.map(toSummary), total, page: query.page, pageSize: query.pageSize, counts };
  }

  async get(id: string): Promise<ApplicationDetail> {
    const row = await this.prisma.jobApplication.findUnique({
      where: { id },
      select: {
        ...SUMMARY_SELECT,
        phone: true,
        employmentType: true,
        workMode: true,
        skills: true,
        motivation: true,
        linkedinUrl: true,
        portfolioUrl: true,
        availableFrom: true,
        salaryExpectation: true,
        locale: true,
        consentAt: true,
        cvFileName: true,
        cvMimeType: true,
        cvSize: true,
        events: { orderBy: { createdAt: "desc" }, select: EVENT_SELECT },
      },
    });
    if (!row) throw new NotFoundException("Application not found.");
    const { cvFileName, cvMimeType, cvSize, events, consentAt, ...rest } = row;
    return {
      ...toSummary(rest),
      ...(rest as unknown as Pick<ApplicationDetail, "phone" | "employmentType" | "workMode" | "skills" | "motivation" | "linkedinUrl" | "portfolioUrl" | "availableFrom" | "salaryExpectation" | "locale">),
      consentAt: consentAt.toISOString(),
      cv: { fileName: cvFileName, mimeType: cvMimeType, size: cvSize },
      events: events.map(toEvent),
      createdAt: rest.createdAt.toISOString(),
    };
  }

  async cv(id: string): Promise<{ fileName: string; mimeType: string; data: Buffer }> {
    const row = await this.prisma.jobApplication.findUnique({ where: { id }, select: { cvFileName: true, cvMimeType: true, cvData: true } });
    if (!row) throw new NotFoundException("Application not found.");
    return { fileName: row.cvFileName, mimeType: row.cvMimeType, data: Buffer.from(row.cvData) };
  }

  /** Moves the application and/or gives it a recruiter; each change goes into its history. */
  async update(user: AuthUser, id: string, input: z.output<typeof updateApplicationSchema>): Promise<ApplicationDetail> {
    const current = await this.prisma.jobApplication.findUnique({ where: { id }, select: { status: true, assigneeId: true } });
    if (!current) throw new NotFoundException("Application not found.");
    let assignee: { id: string; name: string } | null = null;
    if (input.assigneeId) {
      assignee = await this.prisma.user.findFirst({
        where: { id: input.assigneeId, isActive: true, OR: [{ role: "ADMIN" }, { permissions: { some: { area: "RECRUITMENT", level: { in: ["EDIT", "MANAGE"] } } } }] },
        select: { id: true, name: true },
      });
      if (!assignee) throw new BadRequestException({ statusCode: 400, message: "This person cannot look after applications.", fieldErrors: { assigneeId: ["invalid"] } });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.jobApplication.update({ where: { id }, data: { status: input.status, assigneeId: input.assigneeId } });
      if (input.status && input.status !== current.status) {
        await tx.applicationEvent.create({ data: { applicationId: id, type: "STATUS", data: { from: current.status, to: input.status }, userId: user.id } });
      }
      if (input.assigneeId !== undefined && input.assigneeId !== current.assigneeId) {
        await tx.applicationEvent.create({ data: { applicationId: id, type: "ASSIGNED", data: { to: assignee?.name ?? null }, userId: user.id } });
      }
    });
    return this.get(id);
  }

  async addNote(user: AuthUser, id: string, input: z.output<typeof applicationNoteSchema>): Promise<ApplicationEvent> {
    const exists = await this.prisma.jobApplication.count({ where: { id } });
    if (!exists) throw new NotFoundException("Application not found.");
    const row = await this.prisma.applicationEvent.create({ data: { applicationId: id, type: "NOTE", body: input.body, userId: user.id }, select: EVENT_SELECT });
    return toEvent(row);
  }

  /** Deletes the application with its CV and history (e.g. when the applicant asks for their data to be erased). */
  async remove(id: string): Promise<void> {
    const { count } = await this.prisma.jobApplication.deleteMany({ where: { id } });
    if (count === 0) throw new NotFoundException("Application not found.");
  }
}
