import { Injectable } from "@nestjs/common";
import type { AttendanceKind } from "@kouland/contracts";
import type { AuthUser } from "../auth/auth-user";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";

/** The employee a notification is about. */
export interface Subject {
  id: string;
  userId: string | null;
  name: string;
}

export interface PunchFacts {
  kind: AttendanceKind;
  at: Date;
  zone: string;
  workDate: string | null;
  lateMinutes: number | null;
  /** When the shift was due to start (HH:MM). */
  start: string | null;
  placeStatus: string | null;
  placeName: string | null;
  placeDistance: number | null;
}

const TEAM_ATTENDANCE = "/admin/hr/attendance";
const MY_TIME = "/admin/my-hr?view=time";

/**
 * Who hears about attendance, timesheets and pay runs. "Supervisors" are the manager and the department head, or the
 * people with Attendance edit access when there is neither. How each notification is sent (bell, email, text) is
 * chosen in HR settings and applied by NotificationsService.
 */
@Injectable()
export class HrAlertsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async supervisors(employeeId: string): Promise<string[]> {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { userId: true, manager: { select: { userId: true } }, department: { select: { head: { select: { userId: true } } } } },
    });
    const notSelf = (id: string | null | undefined): id is string => Boolean(id) && id !== employee?.userId;
    const ids = [employee?.manager?.userId, employee?.department?.head?.userId].filter(notSelf);
    return ids.length ? ids : (await this.notifications.peopleWithAccess("ATTENDANCE", "EDIT", null)).filter(notSelf);
  }

  /** True once per key: the caller sends the alert, anyone else (a later run, another instance) does not. */
  async claim(key: string): Promise<boolean> {
    const { count } = await this.prisma.hrAlertSent.createMany({ data: [{ workspaceId: currentWorkspaceId(), key }], skipDuplicates: true });
    return count === 1;
  }

  // ---- Time clock ----

  async punched(employee: Subject, event: PunchFacts): Promise<void> {
    // No actor: the person did it themselves, and the confirmation is for them.
    await this.notifications.notify({ userIds: [employee.userId], type: "CLOCK_EVENT", data: { variant: event.kind, at: event.at.toISOString(), zone: event.zone }, link: MY_TIME });
    if (event.lateMinutes && event.workDate && event.start) await this.late(employee, event.workDate, event.start, false);
    if (event.placeStatus === "OUTSIDE") {
      await this.notifications.notify({
        userIds: await this.supervisors(employee.id),
        type: "LOCATION_FLAG",
        data: { who: employee.name, place: event.placeName, distance: event.placeDistance },
        link: TEAM_ATTENDANCE,
      });
    }
  }

  /** Once per shift: whichever comes first, the late clock-in or the check that finds nobody clocked in. */
  async late(employee: Subject, workDate: string, start: string, tellEmployee: boolean): Promise<void> {
    if (!(await this.claim(`late:${employee.id}:${workDate}`))) return;
    if (tellEmployee) await this.notifications.notify({ userIds: [employee.userId], type: "LATE_ARRIVAL", data: { variant: "self", start }, link: "/admin/my-hr" });
    await this.notifications.notify({ userIds: await this.supervisors(employee.id), type: "LATE_ARRIVAL", data: { variant: "team", who: employee.name, start }, link: TEAM_ATTENDANCE });
  }

  async breakOverdue(employee: Subject, workDate: string, alert: string): Promise<void> {
    if (!employee.userId || !(await this.claim(`break:${employee.id}:${workDate}:${alert}`))) return;
    await this.notifications.notify({ userIds: [employee.userId], type: "BREAK_OVERDUE", data: { variant: alert }, link: "/admin/my-hr" });
  }

  /** The shift is over and the person is still clocked in: a reminder to them alone. */
  async stillClockedIn(employee: Subject, workDate: string, end: string): Promise<void> {
    if (!employee.userId || !(await this.claim(`out-soon:${employee.id}:${workDate}`))) return;
    await this.notifications.notify({ userIds: [employee.userId], type: "MISSED_CLOCK_OUT", data: { variant: "soon", end }, link: "/admin/my-hr" });
  }

  async missedClockOut(employee: Subject, workDate: string): Promise<void> {
    if (!(await this.claim(`out:${employee.id}:${workDate}`))) return;
    await this.notifications.notify({ userIds: [employee.userId], type: "MISSED_CLOCK_OUT", data: { variant: "self", date: workDate }, link: "/admin/my-hr" });
    await this.notifications.notify({ userIds: await this.supervisors(employee.id), type: "MISSED_CLOCK_OUT", data: { variant: "team", who: employee.name, date: workDate }, link: TEAM_ATTENDANCE });
  }

  // ---- Corrections and timesheets ----

  async correctionAsked(user: AuthUser, employee: Subject, date: string): Promise<void> {
    await this.notifications.notify({ userIds: await this.supervisors(employee.id), actorId: user.id, type: "CORRECTION_REQUEST", data: { who: employee.name, date }, link: `${TEAM_ATTENDANCE}?view=corrections` });
  }

  async correctionDecided(user: AuthUser, employee: Subject, date: string, status: "APPROVED" | "REFUSED"): Promise<void> {
    await this.notifications.notify({ userIds: [employee.userId], actorId: user.id, type: "CORRECTION_DECIDED", data: { status, date }, link: MY_TIME });
  }

  async timesheetSent(user: AuthUser, employee: Subject, from: string, to: string): Promise<void> {
    await this.notifications.notify({ userIds: await this.supervisors(employee.id), actorId: user.id, type: "TIMESHEET_SUBMITTED", data: { who: employee.name, from, to }, link: `${TEAM_ATTENDANCE}?view=timesheets` });
  }

  async timesheetDecided(user: AuthUser, employee: Subject, from: string, to: string, status: "APPROVED" | "REOPENED"): Promise<void> {
    await this.notifications.notify({ userIds: [employee.userId], actorId: user.id, type: "TIMESHEET_DECIDED", data: { status, from, to }, link: MY_TIME });
  }

  // ---- Pay runs ----

  /** PREPARED and APPROVED reach everyone who can approve and finalize; APPROVED and RETURNED also the preparer. */
  async payRun(user: AuthUser, run: { id: string; periodStart: string; periodEnd: string; preparedById?: string | null }, status: "PREPARED" | "APPROVED" | "RETURNED"): Promise<void> {
    const approvers = status === "RETURNED" ? [] : await this.notifications.peopleWithAccess("PAYROLL", "MANAGE", null);
    await this.notifications.notify({
      userIds: [...approvers, status === "PREPARED" ? null : run.preparedById],
      actorId: user.id,
      type: "PAYROLL_STATUS",
      data: { status, by: user.name, from: run.periodStart, to: run.periodEnd },
      link: `/admin/hr/payroll/${run.id}`,
    });
  }
}
