import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AccessLevel, NotificationType, PermissionArea, Prisma } from "@prisma/client";
import { crmLocaleSchema, hrAlertText, isHrAlert, type CrmLocale, type NotificationList } from "@kouland/contracts";
import { readHrSettings } from "../hr/hr-settings.read";
import { MailSender } from "../mail/mail-sender";
import { sendMessage, twilioSmsConfig } from "../phone/twilio";
import { PrismaService } from "../prisma/prisma.service";
import { buildHrAlertEmail, buildNotificationEmail, formatWhen, type EmailedType } from "./notification-email";
import { workspaceMembers } from "../workspace/members";
import { currentWorkspaceId } from "../workspace/context";

const EMAILED: readonly NotificationType[] = ["TICKET_ASSIGNED", "TASK_ASSIGNED", "APPOINTMENT_ASSIGNED", "TASK_REMINDER", "APPOINTMENT_REMINDER"];
const LEVELS_AT_LEAST: Record<AccessLevel, AccessLevel[]> = { VIEW: ["VIEW", "EDIT", "MANAGE"], EDIT: ["EDIT", "MANAGE"], MANAGE: ["MANAGE"] };

/** Areas that belong to the company, not to a platform: limiting someone to some platforms does not change them. */
const COMPANY_WIDE: readonly PermissionArea[] = ["HR", "ATTENDANCE", "PAYROLL"];

export interface NotifyInput {
  userIds: Array<string | null | undefined>;
  type: NotificationType;
  /** Words for the screen: titles, numbers, names, statuses. `when` (ISO) is worded per person in emails. */
  data: Record<string, string | number | null>;
  /** CRM address, e.g. /admin/tickets/<id>. */
  link: string;
  /** The person who caused it; never notified about their own action. */
  actorId?: string | null;
}

/**
 * In-app notifications (the bell) for new leads, tickets, assignments, reminders and important status changes.
 * Assignments and reminders are also emailed to the person. HR notifications follow the workspace's choices in HR
 * settings: bell, email, and text message for employees who turned texts on. Sending never fails the action that
 * caused it, and emails and texts go out in the background.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailSender,
    private readonly config: ConfigService,
  ) {}

  async notify(input: NotifyInput): Promise<void> {
    const ids = [...new Set(input.userIds.filter((id): id is string => Boolean(id) && id !== input.actorId))];
    if (ids.length === 0) return;
    try {
      const users = await this.prisma.user.findMany({
        // Only members of the workspace the notification is about.
        where: { id: { in: ids }, ...workspaceMembers() },
        select: { id: true, email: true, name: true, locale: true },
      });
      const channels = isHrAlert(input.type) ? (await readHrSettings(this.prisma)).alerts[input.type] : { app: true, email: EMAILED.includes(input.type), sms: false };
      if (channels.app) {
        await this.prisma.notification.createMany({
          data: users.map((user) => ({ workspaceId: currentWorkspaceId(), userId: user.id, type: input.type, data: input.data as Prisma.InputJsonObject, link: input.link })),
        });
      }
      if (channels.email && this.config.get<string>("BREVO_API_KEY")) for (const user of users) void this.email(user, input);
      if (channels.sms) void this.texts(users, input);
    } catch (error) {
      this.logger.error(`Notification ${input.type} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Active accounts with at least `level` on `area` that work on `platformId` (administrators and all-platform
   * accounts always; a null platform reaches only them).
   */
  async peopleWithAccess(area: PermissionArea, level: AccessLevel, platformId: string | null): Promise<string[]> {
    const rows = await this.prisma.user.findMany({
      where: workspaceMembers({
        OR: [
          { role: "ADMIN" },
          {
            permissions: { some: { area, level: { in: LEVELS_AT_LEAST[level] } } },
            ...(COMPANY_WIDE.includes(area) ? {} : { OR: [{ allPlatforms: true }, ...(platformId ? [{ platforms: { some: { platformId } } }] : [])] }),
          },
        ],
      }),
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async list(userId: string): Promise<NotificationList> {
    const [items, unread] = await this.prisma.$transaction([
      this.prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 30 }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return {
      unread,
      items: items.map((item) => ({
        id: item.id,
        type: item.type,
        data: item.data && typeof item.data === "object" && !Array.isArray(item.data) ? (item.data as Record<string, unknown>) : {},
        link: item.link,
        read: item.readAt !== null,
        createdAt: item.createdAt.toISOString(),
      })),
    };
  }

  async markRead(userId: string, id?: string): Promise<void> {
    await this.prisma.notification.updateMany({ where: { userId, readAt: null, ...(id ? { id } : {}) }, data: { readAt: new Date() } });
  }

  private async email(user: { email: string; name: string; locale: string }, input: NotifyInput): Promise<void> {
    const locale = crmLocaleSchema.catch("en").parse(user.locale);
    const url = withWorkspace(`${this.appUrl()}${input.link}`);
    const data = Object.fromEntries(Object.entries(input.data).map(([key, value]) => [key, value === null ? "" : String(value)]));
    data.when = formatWhen(data.when, locale);
    try {
      const email = isHrAlert(input.type)
        ? buildHrAlertEmail({ sentence: hrAlertText(input.type, input.data, locale), locale, name: user.name, url })
        : buildNotificationEmail({ type: input.type as EmailedType, locale, name: user.name, data, url });
      await this.mail.send({ to: [{ email: user.email, name: user.name }], subject: email.subject, html: email.html, text: email.text, tag: `crm-${input.type.toLowerCase()}` });
    } catch (error) {
      this.logger.error(`Email for ${input.type} to ${user.email} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Texts the employees among `users` who turned text messages on, at the phone number on their HR record. */
  private async texts(users: Array<{ id: string; locale: string }>, input: NotifyInput): Promise<void> {
    const config = twilioSmsConfig();
    if (!config || !isHrAlert(input.type)) return;
    try {
      const [employees, number] = await Promise.all([
        this.prisma.employee.findMany({
          where: { userId: { in: users.map((u) => u.id) }, smsAlertsAt: { not: null }, status: { not: "TERMINATED" } },
          select: { userId: true, phone: true, taxCountry: true },
        }),
        this.prisma.phoneNumber.findFirst({ orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }], select: { number: true } }),
      ]);
      for (const employee of employees) {
        const to = textNumber(employee.phone, employee.taxCountry);
        if (!to) continue;
        const locale: CrmLocale = crmLocaleSchema.catch("en").parse(users.find((u) => u.id === employee.userId)?.locale);
        await sendMessage(config, { to, body: `${hrAlertText(input.type, input.data, locale)}. ${STOP_HINT[locale]}`, from: number?.number }).catch((error) =>
          this.logger.error(`Text for ${input.type} failed: ${error instanceof Error ? error.message : String(error)}`),
        );
      }
    } catch (error) {
      this.logger.error(`Texts for ${input.type} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private appUrl(): string {
    const configured = this.config.get<string>("APP_URL") || (this.config.get<string>("CORS_ORIGINS") ?? "").split(",")[0];
    return configured?.trim().replace(/\/+$/, "") || "http://localhost:3100";
  }
}

const STOP_HINT: Record<CrmLocale, string> = {
  en: "Turn these texts off on My HR or reply STOP.",
  fr: "Pour ne plus recevoir ces SMS : Mes RH, ou répondez STOP.",
  es: "Para no recibir estos SMS: Mi RR. HH., o responda STOP.",
};

/** A number texts can be sent to (+15551234567), or null. Ten digits are a US or Canadian number. */
export function textNumber(phone: string | null, country: string): string | null {
  const value = (phone ?? "").replace(/[^\d+]/g, "");
  if (/^\+\d{8,15}$/.test(value)) return value;
  if (!["US", "CA"].includes(country)) return null;
  const digits = value.replace(/^1(?=\d{10}$)/, "");
  return /^\d{10}$/.test(digits) ? `+1${digits}` : null;
}

/** Links in emails open the CRM in the workspace the notification is about. */
function withWorkspace(url: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}ws=${encodeURIComponent(currentWorkspaceId())}`;
}
