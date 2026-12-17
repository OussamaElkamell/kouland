import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from "@nestjs/common";
import { scheduleDayMinutes } from "@kouland/contracts";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId, runInWorkspace } from "../workspace/context";
import { addDays, minutesAfterStart } from "./attendance-rules";
import { AttendanceService } from "./attendance.service";
import { HrAlertsService } from "./hr-alerts.service";
import { HrAuditService } from "./hr-audit.service";
import { readHrSettings } from "./hr-settings.read";

const EVERY_MS = 5 * 60_000;
const DAY = 86_400_000;
/** Minutes after the end of the shift before someone still clocked in is reminded. */
const STILL_IN_AFTER = 60;

/**
 * Every five minutes: late arrivals, breaks due or too long, and missing clock-outs. Once a day: deletes attendance
 * photos and former employees' documents past the workspace's retention time. Every step is claimed first, so it
 * happens once even if several API instances run.
 */
@Injectable()
export class HrAlertsWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(HrAlertsWorker.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly attendance: AttendanceService,
    private readonly alerts: HrAlertsService,
    private readonly audit: HrAuditService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === "test" || process.env.REMINDERS === "off") return;
    this.timer = setInterval(() => void this.run().catch((error) => this.logger.error(String(error))), Number(process.env.HR_ALERTS_EVERY_MS) || EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async run(now = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const workspaces = await this.prisma.workspace.findMany({ where: { employees: { some: {} } }, select: { id: true } });
      for (const { id } of workspaces) {
        // One workspace's problem must not stop the others, nor the alerts the clean-up.
        for (const step of [() => this.timeClock(now), () => this.retention(now)]) {
          await runInWorkspace(id, step).catch((error) => this.logger.error(`Workspace ${id}: ${error instanceof Error ? error.message : String(error)}`));
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async timeClock(now: Date): Promise<void> {
    const rows = await this.attendance.boardRows({}, () => false, now);
    const accounts = new Map(
      (await this.prisma.employee.findMany({ where: { id: { in: rows.map((r) => r.employee.id) } }, select: { id: true, userId: true } })).map((e) => [e.id, e.userId]),
    );
    for (const row of rows) {
      const employee = { id: row.employee.id, name: row.employee.name, userId: accounts.get(row.employee.id) ?? null };
      if (row.status === "LATE" && row.schedule) await this.alerts.late(employee, row.workDate, row.schedule.start, true);
      if (row.breakAlert) await this.alerts.breakOverdue(employee, row.workDate, row.breakAlert);
      if (["WORKING", "MEAL", "BREAK"].includes(row.status) && row.schedule) {
        const schedule = { day: 1, ...row.schedule };
        if (minutesAfterStart(now, row.timeZone, row.workDate, schedule) - scheduleDayMinutes(schedule) >= STILL_IN_AFTER) await this.alerts.stillClockedIn(employee, row.workDate, row.schedule.end);
      }
      // Only recent ones: older days were reported when they happened, or before these alerts existed.
      for (const date of row.missingClockOuts.filter((d) => d >= addDays(row.workDate, -2))) await this.alerts.missedClockOut(employee, date);
    }
  }

  /** Once a day, deletes what the workspace chose not to keep. The punches, paystubs and the audit log always stay. */
  private async retention(now: Date): Promise<void> {
    if (!(await this.alerts.claim(`daily:${now.toISOString().slice(0, 10)}`))) return;
    const workspaceId = currentWorkspaceId();
    await this.prisma.hrAlertSent.deleteMany({ where: { workspaceId, createdAt: { lt: new Date(now.getTime() - 60 * DAY) } } });
    const { photoRetentionDays, documentRetentionYears } = await readHrSettings(this.prisma);
    if (photoRetentionDays > 0) {
      const { count } = await this.prisma.attendancePhoto.deleteMany({ where: { event: { workspaceId, at: { lt: new Date(now.getTime() - photoRetentionDays * DAY) } } } });
      if (count) await this.audit.log(null, "retention.photos", { details: { count, days: photoRetentionDays } });
    }
    if (documentRetentionYears > 0) {
      const today = now.toISOString().slice(0, 10);
      const leftBefore = `${Number(today.slice(0, 4)) - documentRetentionYears}${today.slice(4)}`;
      const { count } = await this.prisma.employeeDocument.deleteMany({ where: { employee: { workspaceId, status: "TERMINATED", endDate: { lt: leftBefore } } } });
      if (count) await this.audit.log(null, "retention.documents", { details: { count, years: documentRetentionYears } });
    }
  }
}
