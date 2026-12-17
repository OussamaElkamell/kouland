import { ConflictException, ForbiddenException, Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import {
  ATTENDANCE_KINDS,
  ATTENDANCE_PHOTO_MAX_BYTES,
  CLOCK_TRANSITIONS,
  levelAllows,
  readShifts,
  type AccessLevel,
  type AttendanceBoard,
  type AttendanceCorrection,
  type AttendanceDay,
  type attendanceDaysQuerySchema,
  type AttendanceEvent,
  type BoardRow,
  type CorrectionChange,
  type correctionDecisionSchema,
  type correctionInputSchema,
  type MyAttendance,
  type punchInputSchema,
  type ScheduleDay,
  type WorkLocation,
  type workLocationInputSchema,
} from "@kouland/contracts";
import type { z } from "zod";
import type { AuthUser } from "../auth/auth-user";
import { notFound } from "../common/prisma-errors";
import { PrismaService } from "../prisma/prisma.service";
import { currentWorkspaceId } from "../workspace/context";
import {
  addDays,
  allowedPlaces,
  checkPlace,
  deviceName,
  fromFirstClockIn,
  lateness,
  localTime,
  minutesAfterStart,
  notInStatus,
  scheduleOn,
  shiftDate,
  sortPunches,
  type Position,
} from "./attendance-rules";
import { EmployeesService } from "./employees.service";
import { HrAlertsService, type Subject } from "./hr-alerts.service";
import { HrAuditService } from "./hr-audit.service";
import { HrSettingsService } from "./hr-settings.service";
import { breakAlert } from "./timesheet-rules";
import { TimesheetsService } from "./timesheets.service";
import { bad, EMPLOYEE_SUMMARY_SELECT, employeeRef, imageType, toEmployeeSummary, type UploadedFileLike } from "./hr-common";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Punches this much older are read along, so a shift that began before the window is whole. */
const LOOK_BACK = 2 * DAY;

const EMPLOYEE_SELECT = {
  id: true,
  userId: true,
  status: true,
  firstName: true,
  lastName: true,
  employeeNumber: true,
  workArrangement: true,
  privacyVersion: true,
  schedule: { select: { name: true, timeZone: true, days: true, graceMinutes: true } },
} satisfies Prisma.EmployeeSelect;
type Clocker = Prisma.EmployeeGetPayload<{ select: typeof EMPLOYEE_SELECT }>;

const EVENT_SELECT = {
  id: true,
  employeeId: true,
  kind: true,
  at: true,
  timeZone: true,
  workDate: true,
  lateMinutes: true,
  latitude: true,
  longitude: true,
  accuracy: true,
  placeStatus: true,
  placeName: true,
  placeDistance: true,
  ip: true,
  device: true,
  correctionId: true,
  voidedById: true,
  photo: { select: { eventId: true } },
} satisfies Prisma.AttendanceEventSelect;
type EventRow = Prisma.AttendanceEventGetPayload<{ select: typeof EVENT_SELECT }>;

const CORRECTION_INCLUDE = { employee: { select: EMPLOYEE_SELECT } } satisfies Prisma.AttendanceCorrectionInclude;
type CorrectionRow = Prisma.AttendanceCorrectionGetPayload<{ include: typeof CORRECTION_INCLUDE }>;

type CorrectionFields = z.output<typeof correctionInputSchema>;

/** Attendance access at this level (administrators always). */
const hasAttendance = (user: AuthUser, level: AccessLevel) => user.role === "ADMIN" || levelAllows(user.access.ATTENDANCE, level);

const toEvent = (row: EventRow): AttendanceEvent => ({
  id: row.id,
  kind: row.kind,
  at: row.at.toISOString(),
  timeZone: row.timeZone,
  lateMinutes: row.lateMinutes,
  hasPhoto: row.photo !== null,
  latitude: row.latitude,
  longitude: row.longitude,
  accuracy: row.accuracy,
  placeStatus: row.placeStatus as AttendanceEvent["placeStatus"],
  placeName: row.placeName,
  placeDistance: row.placeDistance,
  ip: row.ip,
  device: row.device,
  corrected: row.correctionId !== null,
  voided: row.voidedById !== null,
});

/**
 * The time clock. Punches carry the server's time and a live photo and are never edited: corrections are requested,
 * approved by the manager, department head or Attendance (edit), and then add events that replace the originals.
 */
@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly employees: EmployeesService,
    private readonly timesheets: TimesheetsService,
    private readonly settings: HrSettingsService,
    private readonly alerts: HrAlertsService,
    private readonly audit: HrAuditService,
  ) {}

  private subject(employee: Clocker): Subject {
    return { ...employeeRef(employee), userId: employee.userId };
  }

  // ---- Who may see or decide what ----

  /** Null: everyone in the workspace (Attendance access). Otherwise the ids of the person's team; 403 when there is none. */
  private async scope(user: AuthUser): Promise<string[] | null> {
    if (hasAttendance(user, "VIEW")) return null;
    const team = await this.employees.team(user);
    if (team.length === 0) throw new ForbiddenException("You do not have access to this.");
    return team.map((member) => member.id);
  }

  /**
   * Employees whose corrections the person may approve or record: everyone with Attendance edit, else their team.
   * Never their own, except administrators.
   */
  private async decider(user: AuthUser): Promise<(employee: { id: string; userId: string | null }) => boolean> {
    const all = hasAttendance(user, "EDIT");
    const team = all ? new Set<string>() : new Set((await this.employees.team(user)).map((member) => member.id));
    return (employee) => (employee.userId === user.id ? user.role === "ADMIN" : all || team.has(employee.id));
  }

  private async me(user: AuthUser): Promise<Clocker> {
    const row = await this.prisma.employee.findFirst({ where: { userId: user.id }, select: EMPLOYEE_SELECT });
    if (!row) throw notFound("Employee");
    return row;
  }

  // ---- Reading ----

  private async workspaceZone(): Promise<string> {
    const row = await this.prisma.workspace.findUniqueOrThrow({ where: { id: currentWorkspaceId() }, select: { timeZone: true } });
    return row.timeZone;
  }

  private zoneOf(employee: Pick<Clocker, "schedule">, workspaceZone: string): string {
    return employee.schedule?.timeZone || workspaceZone;
  }

  private daysOf(employee: Pick<Clocker, "schedule">): ScheduleDay[] {
    return (employee.schedule?.days ?? []) as unknown as ScheduleDay[];
  }

  /** Every punch (replaced ones too) between two instants, oldest first, per employee. */
  private async eventsOf(employeeIds: string[] | null, from: Date, to: Date): Promise<Map<string, EventRow[]>> {
    const rows = await this.prisma.attendanceEvent.findMany({
      where: { ...(employeeIds ? { employeeId: { in: employeeIds } } : {}), at: { gte: from, lte: to } },
      orderBy: { at: "asc" },
      select: EVENT_SELECT,
    });
    const map = new Map<string, EventRow[]>();
    for (const row of rows) {
      const list = map.get(row.employeeId);
      if (list) list.push(row);
      else map.set(row.employeeId, [row]);
    }
    return map;
  }

  /** The punches that count, read as shifts. */
  private read(rows: EventRow[], now: Date) {
    return readShifts(fromFirstClockIn(sortPunches(rows.filter((row) => row.voidedById === null))), now);
  }

  /** The day a punch that starts a shift belongs to. */
  private dateOf(event: EventRow): string {
    return event.workDate ?? localTime(event.at, event.timeZone).date;
  }

  /** Groups an employee's punches by the day their shift started, newest first. */
  private groupDays(employee: Clocker, rows: EventRow[], zone: string, now: Date, canCorrect = false): AttendanceDay[] {
    const { shifts } = this.read(rows, now);
    const dayOf = new Map<string, string>();
    const missing = new Set<string>();
    for (const shift of shifts) {
      const date = this.dateOf(shift.events[0]!);
      for (const event of shift.events) dayOf.set(event.id, date);
      if (shift.status === "MISSING_OUT") missing.add(date);
    }
    const days = new Map<string, EventRow[]>();
    for (const row of sortPunches(rows)) {
      const date = dayOf.get(row.id) ?? this.dateOf(row);
      days.set(date, [...(days.get(date) ?? []), row]);
    }
    return [...days.entries()]
      .sort(([a], [b]) => (a < b ? 1 : -1))
      .map(([workDate, events]) => ({
        employee: { ...employeeRef(employee), employeeNumber: employee.employeeNumber },
        workDate,
        timeZone: zone,
        lateMinutes: events.find((e) => e.kind === "CLOCK_IN" && e.voidedById === null)?.lateMinutes ?? null,
        missingClockOut: missing.has(workDate),
        canCorrect,
        events: events.map(toEvent),
      }));
  }

  /** The signed-in person's clock and their last two weeks. */
  async mine(user: AuthUser): Promise<MyAttendance> {
    const employee = await this.me(user);
    const now = new Date();
    const zone = this.zoneOf(employee, await this.workspaceZone());
    const days = this.daysOf(employee);
    const rows = (await this.eventsOf([employee.id], new Date(now.getTime() - 17 * DAY), now)).get(employee.id) ?? [];
    const { state, shifts } = this.read(rows, now);
    const today = shiftDate(now, zone, days);
    const schedule = scheduleOn(days, today);
    const canClock = employee.status === "ACTIVE";
    const since = addDays(today, -14);
    const corrections = await this.prisma.attendanceCorrection.findMany({ where: { employeeId: employee.id }, orderBy: { createdAt: "desc" }, take: 20, include: CORRECTION_INCLUDE });
    const last = shifts[shifts.length - 1];
    return {
      now: now.toISOString(),
      timeZone: zone,
      canClock,
      state,
      since: state === "OUT" ? null : (last?.events[last.events.length - 1]?.at.toISOString() ?? null),
      allowed: canClock ? ATTENDANCE_KINDS.filter((kind) => CLOCK_TRANSITIONS[state][kind]) : [],
      schedule: schedule ? { name: employee.schedule!.name, start: schedule.start, end: schedule.end } : null,
      days: this.groupDays(employee, rows, zone, now).filter((day) => day.workDate >= since),
      corrections: corrections.map((row) => this.toCorrection(row, zone, false)),
      notice: await this.noticeFor(employee),
    };
  }

  // ---- Privacy notice ----

  /** The current notice, and whether the employee accepted that version. */
  private async noticeFor(employee: Pick<Clocker, "privacyVersion">): Promise<MyAttendance["notice"]> {
    const { privacyNotice, privacyNoticeVersion, photoRetentionDays } = await this.settings.get();
    return { version: privacyNoticeVersion, text: privacyNotice, accepted: employee.privacyVersion === privacyNoticeVersion, photoDays: photoRetentionDays };
  }

  /** The employee read the notice about photos and location. `version` is the one they saw. */
  async acceptNotice(user: AuthUser, version: number): Promise<MyAttendance> {
    const employee = await this.me(user);
    const { privacyNoticeVersion } = await this.settings.get();
    if (version !== privacyNoticeVersion) throw this.conflict("noticeChanged", "The privacy notice has changed. Read the new one.");
    if (employee.privacyVersion !== version) {
      await this.prisma.employee.update({ where: { id: employee.id }, data: { privacyVersion: version, privacyAcceptedAt: new Date() } });
      await this.audit.log(user, "privacy.accepted", { employeeId: employee.id, details: { version } });
    }
    return this.mine(user);
  }

  // ---- The team ----

  /** Where everyone (or the person's team) is right now. */
  async board(user: AuthUser): Promise<AttendanceBoard> {
    const ids = await this.scope(user);
    const now = new Date();
    return { now: now.toISOString(), scope: ids ? "team" : "all", rows: await this.boardRows(ids ? { id: { in: ids } } : {}, await this.decider(user), now) };
  }

  /** The live board's rows for some employees (also read by the dashboard and the alerts worker). */
  async boardRows(where: Prisma.EmployeeWhereInput, mayCorrect: (employee: { id: string; userId: string | null }) => boolean, now: Date): Promise<BoardRow[]> {
    const workspaceZone = await this.workspaceZone();
    const employees = await this.prisma.employee.findMany({
      where: { AND: [where, { status: { in: ["ACTIVE", "ON_LEAVE"] } }] },
      orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      select: { ...EMPLOYEE_SUMMARY_SELECT, userId: true, taxCountry: true, taxRegion: true, employmentType: true, schedule: EMPLOYEE_SELECT.schedule },
    });
    const policies = await this.timesheets.activePolicies();
    const employeeIds = employees.map((e) => e.id);
    const today = now.toISOString().slice(0, 10);
    const [events, leave, pending] = await Promise.all([
      this.eventsOf(employeeIds, new Date(now.getTime() - 9 * DAY), now),
      // A day either side: "today" depends on each employee's time zone.
      this.prisma.leaveRequest.findMany({
        where: { employeeId: { in: employeeIds }, status: "APPROVED", startDate: { lte: addDays(today, 2) }, endDate: { gte: addDays(today, -2) } },
        select: { employeeId: true, startDate: true, endDate: true },
      }),
      this.prisma.attendanceCorrection.findMany({ where: { employeeId: { in: employeeIds }, status: "PENDING" }, select: { employeeId: true } }),
    ]);
    const rows: BoardRow[] = [];
    for (const e of employees) {
      const zone = this.zoneOf(e, workspaceZone);
      const days = this.daysOf(e);
      const grace = e.schedule?.graceMinutes ?? 0;
      const { state, shifts } = this.read(events.get(e.id) ?? [], now);
      const last = shifts[shifts.length - 1];
      // Still on a shift that began yesterday: that shift is the one to show.
      const workDate = state !== "OUT" && last ? this.dateOf(last.events[0]!) : shiftDate(now, zone, days);
      if (e.startDate > workDate) continue;
      const punches = shifts.filter((shift) => this.dateOf(shift.events[0]!) === workDate).flatMap((shift) => shift.events);
      const schedule = scheduleOn(days, workDate);
      const away = e.status === "ON_LEAVE" || leave.some((l) => l.employeeId === e.id && l.startDate <= workDate && l.endDate >= workDate);
      const status: BoardRow["status"] = state !== "OUT" ? state : punches.length ? "FINISHED" : away ? "ON_LEAVE" : notInStatus(now, zone, workDate, days, grace);
      const firstIn = punches.find((p) => p.kind === "CLOCK_IN");
      const { id, employeeNumber, firstName, lastName, preferredName, name, jobTitle, department, hasPhoto, workArrangement } = toEmployeeSummary(e);
      rows.push({
        employee: { id, employeeNumber, firstName, lastName, preferredName, name, jobTitle, department, hasPhoto, workArrangement },
        status,
        since: punches[punches.length - 1]?.at.toISOString() ?? null,
        timeZone: zone,
        workDate,
        schedule: schedule ? { start: schedule.start, end: schedule.end } : null,
        firstIn: firstIn?.at.toISOString() ?? null,
        lateMinutes: firstIn ? firstIn.lateMinutes : status === "LATE" && schedule ? minutesAfterStart(now, zone, workDate, schedule) : null,
        placeIssue: punches.some((p) => p.placeStatus === "OUTSIDE") ? "OUTSIDE" : punches.some((p) => p.placeStatus === "UNKNOWN") ? "UNKNOWN" : null,
        missingClockOuts: [...new Set(shifts.filter((shift) => shift.status === "MISSING_OUT").map((shift) => this.dateOf(shift.events[0]!)))],
        pendingCorrections: pending.filter((c) => c.employeeId === e.id).length,
        photoEventId: [...punches].reverse().find((p) => p.photo)?.id ?? null,
        canCorrect: mayCorrect(e),
        breakAlert: state === "OUT" ? null : breakAlert(last, this.timesheets.policiesOf(policies, e), now),
      });
    }
    return rows;
  }

  /** Punches per employee and day between two dates. */
  async days(user: AuthUser, query: z.output<typeof attendanceDaysQuerySchema>): Promise<AttendanceDay[]> {
    const ids = await this.scope(user);
    if (query.employeeId && ids && !ids.includes(query.employeeId)) throw new ForbiddenException("You do not have access to this.");
    const mayCorrect = await this.decider(user);
    const wanted = query.employeeId ? [query.employeeId] : ids;
    const now = new Date();
    const workspaceZone = await this.workspaceZone();
    const start = new Date(Date.parse(`${query.from}T00:00:00Z`) - LOOK_BACK);
    const end = new Date(Date.parse(`${query.to}T00:00:00Z`) + 3 * DAY);
    const events = await this.eventsOf(wanted, start, end);
    const employees = await this.prisma.employee.findMany({ where: { id: { in: [...events.keys()] } }, select: EMPLOYEE_SELECT });
    return employees
      .flatMap((e) => this.groupDays(e, events.get(e.id) ?? [], this.zoneOf(e, workspaceZone), now, mayCorrect(e)))
      .filter((day) => day.workDate >= query.from && day.workDate <= query.to)
      .sort((a, b) => (a.workDate === b.workDate ? a.employee.name.localeCompare(b.employee.name) : a.workDate < b.workDate ? 1 : -1));
  }

  /** The person's own punches between two dates, with their photos, newest first. */
  async myDays(user: AuthUser, from: string, to: string): Promise<AttendanceDay[]> {
    const employee = await this.me(user);
    const start = new Date(Date.parse(`${from}T00:00:00Z`) - LOOK_BACK);
    const end = new Date(Date.parse(`${to}T00:00:00Z`) + 3 * DAY);
    const rows = (await this.eventsOf([employee.id], start, end)).get(employee.id) ?? [];
    return this.groupDays(employee, rows, this.zoneOf(employee, await this.workspaceZone()), new Date())
      .filter((day) => day.workDate >= from && day.workDate <= to)
      .sort((a, b) => b.workDate.localeCompare(a.workDate));
  }

  /** The photo of a punch: the person's own, their team's, or anyone's with Attendance access. */
  async photo(user: AuthUser, eventId: string): Promise<{ fileName: string; mimeType: string; data: Buffer }> {
    const event = await this.prisma.attendanceEvent.findUnique({ where: { id: eventId }, select: { employeeId: true, employee: { select: { userId: true } } } });
    if (!event) throw notFound("Photo");
    if (event.employee.userId !== user.id) {
      const ids = await this.scope(user);
      if (ids && !ids.includes(event.employeeId)) throw new ForbiddenException("You cannot see this photo.");
    }
    const row = await this.prisma.attendancePhoto.findUnique({ where: { eventId } });
    if (!row) throw notFound("Photo");
    return { fileName: `attendance.${row.mimeType.split("/")[1]}`, mimeType: row.mimeType, data: Buffer.from(row.data) };
  }

  // ---- Punching ----

  /** One action at a time per employee: two taps, or two devices, wait for each other. */
  private async lock(tx: Prisma.TransactionClient, employeeId: string): Promise<void> {
    await tx.$queryRaw`SELECT "id" FROM "employees" WHERE "id" = ${employeeId} FOR UPDATE`;
  }

  private conflict(code: string, message: string): ConflictException {
    return new ConflictException({ statusCode: 409, message, fieldErrors: { kind: [code] } });
  }

  async punch(user: AuthUser, input: z.output<typeof punchInputSchema>, file: UploadedFileLike | undefined, meta: { ip: string | null; userAgent: string | null }): Promise<MyAttendance> {
    const employee = await this.me(user);
    if (employee.status !== "ACTIVE") throw this.conflict("notActive", "Only active employees can use the time clock.");
    if (!(await this.noticeFor(employee)).accepted) throw this.conflict("privacyNotice", "Read and accept the privacy notice before using the time clock.");
    if (!file || file.size === 0) throw bad("file", "A live photo is required.", "required");
    if (file.size > ATTENDANCE_PHOTO_MAX_BYTES) throw bad("file", "The photo is too large.", "tooLarge");
    const mimeType = imageType(file.buffer);
    if (!mimeType) throw bad("file", "The photo must be an image.", "wrongType");

    const zone = this.zoneOf(employee, await this.workspaceZone());
    const position: Position | null = input.latitude !== null && input.longitude !== null ? { latitude: input.latitude, longitude: input.longitude, accuracy: input.accuracy } : null;
    const locations = await this.prisma.workLocation.findMany({ where: { isActive: true, OR: [{ employeeId: null }, { employeeId: employee.id }] } });
    const places = allowedPlaces(
      employee.workArrangement,
      locations.filter((l) => !l.employeeId),
      locations.filter((l) => l.employeeId),
    );

    const recorded = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, employee.id);
      const now = new Date();
      const rows = await tx.attendanceEvent.findMany({
        where: { employeeId: employee.id, voidedById: null, at: { gte: new Date(now.getTime() - LOOK_BACK) } },
        orderBy: { at: "asc" },
        select: EVENT_SELECT,
      });
      const last = rows[rows.length - 1];
      if (last && last.kind === input.kind && now.getTime() - last.at.getTime() < 60_000) throw this.conflict("alreadyRecorded", "This was already recorded.");
      const { state } = this.read(rows, now);
      if (!CLOCK_TRANSITIONS[state][input.kind]) throw this.conflict("notNow", "This is not possible right now.");
      return tx.attendanceEvent.create({
        select: { kind: true, at: true, workDate: true, lateMinutes: true, placeStatus: true, placeName: true, placeDistance: true },
        data: {
          workspaceId: currentWorkspaceId(),
          employeeId: employee.id,
          kind: input.kind,
          at: now,
          timeZone: zone,
          ...this.clockInData(employee, input.kind, now, zone),
          latitude: position?.latitude ?? null,
          longitude: position?.longitude ?? null,
          accuracy: position?.accuracy ?? null,
          ...checkPlace(places, position),
          ip: meta.ip,
          device: deviceName(meta.userAgent),
          userAgent: meta.userAgent?.slice(0, 500) ?? null,
          photo: { create: { mimeType, data: Uint8Array.from(file.buffer) } },
        },
      });
    });
    const start = recorded.workDate ? (scheduleOn(this.daysOf(employee), recorded.workDate)?.start ?? null) : null;
    await this.alerts.punched(this.subject(employee), { ...recorded, zone, start });
    return this.mine(user);
  }

  /** The shift's day and how late it started, kept on a clock-in. */
  private clockInData(employee: Clocker, kind: AttendanceEvent["kind"], at: Date, zone: string): { workDate: string | null; lateMinutes: number | null } {
    if (kind !== "CLOCK_IN") return { workDate: null, lateMinutes: null };
    const days = this.daysOf(employee);
    const workDate = shiftDate(at, zone, days);
    return { workDate, lateMinutes: lateness(at, zone, workDate, days, employee.schedule?.graceMinutes ?? 0) };
  }

  // ---- Corrections ----

  private toCorrection(row: CorrectionRow, zone: string, canDecide: boolean): AttendanceCorrection {
    return {
      id: row.id,
      employee: employeeRef(row.employee),
      workDate: row.workDate,
      timeZone: zone,
      changes: row.changes as unknown as CorrectionChange[],
      reason: row.reason,
      explanation: row.explanation,
      status: row.status,
      requestedBy: row.requestedByName,
      decidedBy: row.decidedByName,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      decisionNote: row.decisionNote,
      createdAt: row.createdAt.toISOString(),
      canDecide: canDecide && row.status === "PENDING",
    };
  }

  /**
   * Checks the changes against the punches as they are now and completes them with the original kind and time. The
   * corrected punches must still make sense (no meal before the clock-in, no clock-out during a break…).
   */
  private async prepare(
    tx: Prisma.TransactionClient,
    employee: Clocker,
    workDate: string,
    zone: string,
    changes: Array<{ type: "ADD" | "MOVE" | "REMOVE"; kind?: AttendanceEvent["kind"]; eventId?: string | null; at?: string | null }>,
  ): Promise<CorrectionChange[]> {
    const now = new Date();
    const ids = changes.flatMap((c) => (c.eventId ? [c.eventId] : []));
    const targets = await tx.attendanceEvent.findMany({ where: { id: { in: ids }, employeeId: employee.id, voidedById: null }, select: EVENT_SELECT });
    const full = changes.map((change): CorrectionChange => {
      const target = change.type === "ADD" ? null : targets.find((t) => t.id === change.eventId);
      if (target === undefined) throw bad("changes", "One of these times was already corrected.", "alreadyCorrected");
      const at = change.type === "REMOVE" ? null : new Date(change.at!);
      if (at && at > now) throw bad("changes", "A time is in the future.", "future");
      for (const instant of [at, target?.at]) {
        const date = instant && localTime(instant, zone).date;
        // A shift may end the next day.
        if (date && (date < workDate || date > addDays(workDate, 1))) throw bad("changes", "A time is not on this day.", "date");
      }
      return { type: change.type, kind: target?.kind ?? change.kind!, eventId: target?.id ?? null, from: target?.at.toISOString() ?? null, at: at?.toISOString() ?? null };
    });
    const instants = full.flatMap((c) => [c.from, c.at]).flatMap((iso) => (iso ? [Date.parse(iso)] : []));
    const first = Math.min(...instants);
    const around = await tx.attendanceEvent.findMany({
      where: { employeeId: employee.id, voidedById: null, id: { notIn: ids }, at: { gte: new Date(first - LOOK_BACK), lte: new Date(Math.max(...instants) + LOOK_BACK) } },
      select: { kind: true, at: true },
    });
    const added = full.flatMap((c) => (c.at ? [{ kind: c.kind, at: new Date(c.at) }] : []));
    const { invalid } = readShifts(fromFirstClockIn(sortPunches([...around, ...added]), first - 17 * HOUR), now);
    if (invalid) throw bad("changes", "These times do not fit together: check the order of the clock-in, breaks and clock-out.", "sequence");
    return full;
  }

  /** Adds the corrected punches and marks the ones they replace. */
  private async apply(tx: Prisma.TransactionClient, user: AuthUser, employee: Clocker, correction: { id: string; workDate: string }, zone: string, changes: CorrectionChange[]): Promise<void> {
    const ids = changes.flatMap((c) => (c.eventId ? [c.eventId] : []));
    if (ids.length) await tx.attendanceEvent.updateMany({ where: { id: { in: ids }, employeeId: employee.id }, data: { voidedById: correction.id } });
    for (const change of changes) {
      if (!change.at) continue;
      const at = new Date(change.at);
      await tx.attendanceEvent.create({
        data: {
          workspaceId: currentWorkspaceId(),
          employeeId: employee.id,
          kind: change.kind,
          at,
          timeZone: zone,
          ...this.clockInData(employee, change.kind, at, zone),
          correctionId: correction.id,
          replacesId: change.eventId,
        },
      });
    }
    await tx.hrAuditLog.create({
      data: {
        workspaceId: currentWorkspaceId(),
        employeeId: employee.id,
        actorId: user.id,
        actorName: user.name,
        action: "attendance.corrected",
        details: { correctionId: correction.id, workDate: correction.workDate, changes } as unknown as Prisma.InputJsonValue,
      },
    });
  }

  private correctionData(user: AuthUser, employee: Clocker, input: CorrectionFields, changes: CorrectionChange[]) {
    return {
      workspaceId: currentWorkspaceId(),
      employeeId: employee.id,
      workDate: input.workDate,
      changes: changes as unknown as Prisma.InputJsonValue,
      reason: input.reason,
      explanation: input.explanation,
      requestedById: user.id,
      requestedByName: user.name,
    };
  }

  /** The employee asks for a day to be corrected. */
  async request(user: AuthUser, input: CorrectionFields): Promise<AttendanceCorrection> {
    const employee = await this.me(user);
    const zone = this.zoneOf(employee, await this.workspaceZone());
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, employee.id);
      const waiting = await tx.attendanceCorrection.count({ where: { employeeId: employee.id, workDate: input.workDate, status: "PENDING" } });
      if (waiting) throw bad("changes", "A correction for this day is already waiting.", "alreadyWaiting");
      await this.timesheets.assertOpen(tx, employee.id, input.workDate);
      const changes = await this.prepare(tx, employee, input.workDate, zone, input.changes);
      return tx.attendanceCorrection.create({ data: this.correctionData(user, employee, input, changes), include: CORRECTION_INCLUDE });
    });
    await this.alerts.correctionAsked(user, this.subject(employee), input.workDate);
    return this.toCorrection(row, zone, false);
  }

  /** The manager or Attendance (edit) corrects an employee's day: it applies at once. */
  async record(user: AuthUser, employeeId: string, input: CorrectionFields): Promise<AttendanceCorrection> {
    const employee = await this.prisma.employee.findUnique({ where: { id: employeeId }, select: EMPLOYEE_SELECT });
    if (!employee) throw notFound("Employee");
    if (!(await this.decider(user))(employee)) throw new ForbiddenException("You cannot correct this employee's attendance.");
    const zone = this.zoneOf(employee, await this.workspaceZone());
    const row = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, employee.id);
      await this.timesheets.assertOpen(tx, employee.id, input.workDate);
      const changes = await this.prepare(tx, employee, input.workDate, zone, input.changes);
      const created = await tx.attendanceCorrection.create({
        data: { ...this.correctionData(user, employee, input, changes), status: "APPROVED", decidedById: user.id, decidedByName: user.name, decidedAt: new Date() },
        include: CORRECTION_INCLUDE,
      });
      await this.apply(tx, user, employee, created, zone, changes);
      return created;
    });
    await this.alerts.correctionDecided(user, this.subject(employee), input.workDate, "APPROVED");
    return this.toCorrection(row, zone, false);
  }

  async corrections(user: AuthUser, view: "pending" | "all"): Promise<AttendanceCorrection[]> {
    const ids = await this.scope(user);
    const mayDecide = await this.decider(user);
    const workspaceZone = await this.workspaceZone();
    const rows = await this.prisma.attendanceCorrection.findMany({
      where: { ...(ids ? { employeeId: { in: ids } } : {}), ...(view === "pending" ? { status: "PENDING" } : {}) },
      orderBy: { createdAt: view === "pending" ? "asc" : "desc" },
      take: 100,
      include: CORRECTION_INCLUDE,
    });
    return rows.map((row) => this.toCorrection(row, this.zoneOf(row.employee, workspaceZone), mayDecide(row.employee)));
  }

  async decide(user: AuthUser, id: string, input: z.output<typeof correctionDecisionSchema>): Promise<AttendanceCorrection> {
    const found = await this.prisma.attendanceCorrection.findUnique({ where: { id }, include: CORRECTION_INCLUDE });
    if (!found) throw notFound("Correction");
    if (!(await this.decider(user))(found.employee)) throw new ForbiddenException("You cannot decide this correction.");
    const zone = this.zoneOf(found.employee, await this.workspaceZone());
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, found.employeeId);
      const { count } = await tx.attendanceCorrection.updateMany({
        where: { id, status: "PENDING" },
        data: { status: input.status, decisionNote: input.note, decidedById: user.id, decidedByName: user.name, decidedAt: new Date() },
      });
      if (count === 0) throw bad("status", "This correction was already decided.", "alreadyDecided");
      if (input.status !== "APPROVED") {
        await this.audit.log(user, "correction.refused", { employeeId: found.employeeId, details: { workDate: found.workDate } }, tx);
        return;
      }
      await this.timesheets.assertOpen(tx, found.employeeId, found.workDate);
      // The punches may have changed since it was asked: check again.
      const changes = await this.prepare(tx, found.employee, found.workDate, zone, found.changes as unknown as CorrectionChange[]);
      await this.apply(tx, user, found.employee, found, zone, changes);
    });
    await this.alerts.correctionDecided(user, this.subject(found.employee), found.workDate, input.status);
    const row = await this.prisma.attendanceCorrection.findUniqueOrThrow({ where: { id }, include: CORRECTION_INCLUDE });
    return this.toCorrection(row, zone, false);
  }

  /** The employee withdraws a request nobody decided yet. */
  async cancel(user: AuthUser, id: string): Promise<void> {
    const employee = await this.me(user);
    const { count } = await this.prisma.attendanceCorrection.updateMany({ where: { id, employeeId: employee.id, status: "PENDING" }, data: { status: "CANCELLED" } });
    if (count === 0) throw notFound("Correction");
  }

  // ---- Work locations ----

  async locations(): Promise<WorkLocation[]> {
    const rows = await this.prisma.workLocation.findMany({ orderBy: { name: "asc" }, include: { employee: { select: { id: true, firstName: true, lastName: true } } } });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      latitude: row.latitude,
      longitude: row.longitude,
      radiusMeters: row.radiusMeters,
      isActive: row.isActive,
      employee: row.employee ? employeeRef(row.employee) : null,
    }));
  }

  async saveLocation(id: string | null, input: z.output<typeof workLocationInputSchema>): Promise<WorkLocation> {
    if (id && !(await this.prisma.workLocation.count({ where: { id } }))) throw notFound("Location");
    if (input.employeeId && !(await this.prisma.employee.count({ where: { id: input.employeeId } }))) throw bad("employeeId", "This employee does not exist.");
    const row = id
      ? await this.prisma.workLocation.update({ where: { id }, data: input })
      : await this.prisma.workLocation.create({ data: { ...input, workspaceId: currentWorkspaceId() } });
    return (await this.locations()).find((location) => location.id === row.id)!;
  }

  async removeLocation(id: string): Promise<void> {
    const { count } = await this.prisma.workLocation.deleteMany({ where: { id } });
    if (count === 0) throw notFound("Location");
  }
}
