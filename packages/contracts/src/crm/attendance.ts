import { z } from "zod";
import { ERROR_CODES, idSchema, optionalText, refSchema, text } from "./common";
import { employeeSummarySchema } from "./hr";

// ---- Attendance: the time clock, corrections and work locations ----

export const ATTENDANCE_KINDS = ["CLOCK_IN", "MEAL_START", "MEAL_END", "BREAK_START", "BREAK_END", "CLOCK_OUT"] as const;
export type AttendanceKind = (typeof ATTENDANCE_KINDS)[number];
export const CORRECTION_REASONS = ["FORGOT", "NO_CAMERA", "DEVICE", "WRONG_TIME", "OTHER"] as const;
export const CORRECTION_STATUSES = ["PENDING", "APPROVED", "REFUSED", "CANCELLED"] as const;
export const PLACE_STATUSES = ["INSIDE", "OUTSIDE", "UNKNOWN"] as const;

/** Where a person is on the clock. */
export const CLOCK_STATES = ["OUT", "WORKING", "MEAL", "BREAK"] as const;
export type ClockState = (typeof CLOCK_STATES)[number];

/** What each state allows, and where it leads. Anything else is refused (a second clock-in, clocking out on a break…). */
export const CLOCK_TRANSITIONS: Record<ClockState, Partial<Record<AttendanceKind, ClockState>>> = {
  OUT: { CLOCK_IN: "WORKING" },
  WORKING: { MEAL_START: "MEAL", BREAK_START: "BREAK", CLOCK_OUT: "OUT" },
  MEAL: { MEAL_END: "WORKING" },
  BREAK: { BREAK_END: "WORKING" },
};

/** A shift still open after this many hours has a missing clock-out: the person starts a new one. */
export const MAX_SHIFT_HOURS = 16;
const MAX_SHIFT_MS = MAX_SHIFT_HOURS * 3_600_000;

export interface Punch {
  kind: AttendanceKind;
  /** ISO instant or Date. */
  at: string | Date;
}
export interface Shift<T extends Punch> {
  events: T[];
  /** CLOSED: clocked out. OPEN: still going. MISSING_OUT: left open too long, or a new shift started. */
  status: "OPEN" | "CLOSED" | "MISSING_OUT";
}
const ms = (at: string | Date) => (at instanceof Date ? at.getTime() : Date.parse(at));

/**
 * Reads punches (oldest first) as shifts. `invalid` is the first punch that does not fit (e.g. a meal before any
 * clock-in), or null when the whole list makes sense.
 */
export function readShifts<T extends Punch>(events: T[], now: Date = new Date()): { state: ClockState; shifts: Shift<T>[]; invalid: T | null } {
  const shifts: Shift<T>[] = [];
  let state: ClockState = "OUT";
  let open: Shift<T> | null = null;
  let invalid: T | null = null;
  const expire = (at: number) => {
    if (open && at - ms(open.events[0]!.at) > MAX_SHIFT_MS) {
      open.status = "MISSING_OUT";
      open = null;
      state = "OUT";
    }
  };
  for (const event of events) {
    expire(ms(event.at));
    const next: ClockState | undefined = CLOCK_TRANSITIONS[state][event.kind];
    if (!next) {
      invalid ??= event;
      continue;
    }
    if (event.kind === "CLOCK_IN") {
      open = { events: [event], status: "OPEN" };
      shifts.push(open);
    } else open!.events.push(event);
    state = next;
    if (event.kind === "CLOCK_OUT") {
      open!.status = "CLOSED";
      open = null;
    }
  }
  expire(now.getTime());
  return { state, shifts, invalid };
}

const coordinate = (limit: number) =>
  z
    .union([z.literal(""), z.null(), z.undefined(), z.coerce.number().min(-limit, ERROR_CODES.invalid).max(limit, ERROR_CODES.invalid)])
    .transform((v) => (v === "" || v === undefined ? null : v));

/** POST /hr/me/attendance (multipart): the punch, the live photo in `file`, and the position when the browser shared it. */
export const punchInputSchema = z.object({
  kind: z.enum(ATTENDANCE_KINDS),
  latitude: coordinate(90),
  longitude: coordinate(180),
  accuracy: coordinate(1_000_000),
});
export type PunchInput = z.input<typeof punchInputSchema>;

/** Attendance photos are shrunk in the browser (about 640 px JPEG, under 100 KB); this is only a ceiling. */
export const ATTENDANCE_PHOTO_MAX_BYTES = 1024 * 1024;

export const attendanceEventSchema = z.object({
  id: z.string(),
  kind: z.enum(ATTENDANCE_KINDS),
  at: z.string(),
  timeZone: z.string(),
  lateMinutes: z.number().int().nullable(),
  hasPhoto: z.boolean(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  accuracy: z.number().nullable(),
  placeStatus: z.enum(PLACE_STATUSES).nullable(),
  placeName: z.string().nullable(),
  placeDistance: z.number().int().nullable(),
  ip: z.string().nullable(),
  device: z.string().nullable(),
  /** True when an approved correction added it. */
  corrected: z.boolean(),
  /** True when a correction replaced or removed it: kept for the record, no longer counted. */
  voided: z.boolean(),
});
export type AttendanceEvent = z.infer<typeof attendanceEventSchema>;

/** One employee's punches on one day (the day their shift started), replaced ones included. */
export const attendanceDaySchema = z.object({
  employee: refSchema.extend({ employeeNumber: z.string() }),
  workDate: z.string(),
  timeZone: z.string(),
  lateMinutes: z.number().int().nullable(),
  missingClockOut: z.boolean(),
  /** The viewer may correct it: never their own day, except administrators. */
  canCorrect: z.boolean(),
  events: z.array(attendanceEventSchema),
});
export type AttendanceDay = z.infer<typeof attendanceDaySchema>;

// ---- Corrections ----

const instant = z
  .string({ required_error: ERROR_CODES.required })
  .datetime({ offset: true, message: ERROR_CODES.date });

export const correctionChangeInputSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ADD"), kind: z.enum(ATTENDANCE_KINDS), at: instant }),
  z.object({ type: z.literal("MOVE"), eventId: idSchema, at: instant }),
  z.object({ type: z.literal("REMOVE"), eventId: idSchema }),
]);

const requestFields = {
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, ERROR_CODES.date),
  changes: z
    .array(correctionChangeInputSchema)
    .min(1, ERROR_CODES.required)
    .max(20, ERROR_CODES.invalid)
    .refine((changes) => {
      const ids = changes.flatMap((c) => (c.type === "ADD" ? [] : [c.eventId]));
      return new Set(ids).size === ids.length;
    }, ERROR_CODES.invalid),
  reason: z.enum(CORRECTION_REASONS),
  explanation: text(1000),
};
/** POST /hr/me/attendance/corrections (the employee, for their manager to approve). */
export const correctionInputSchema = z.object(requestFields);
export type CorrectionInput = z.input<typeof correctionInputSchema>;
/** POST /hr/attendance/corrections: the manager or HR records it for an employee; it applies at once. */
export const correctionRecordSchema = z.object({ employeeId: idSchema, ...requestFields });
export type CorrectionRecordInput = z.input<typeof correctionRecordSchema>;
export const correctionDecisionSchema = z.object({ status: z.enum(["APPROVED", "REFUSED"]), note: optionalText(1000) });
export type CorrectionDecisionInput = z.input<typeof correctionDecisionSchema>;

/** A change as it is kept: what it does, and what the punch was before. */
export const correctionChangeSchema = z.object({
  type: z.enum(["ADD", "MOVE", "REMOVE"]),
  kind: z.enum(ATTENDANCE_KINDS),
  eventId: z.string().nullable(),
  from: z.string().nullable(),
  at: z.string().nullable(),
});
export type CorrectionChange = z.infer<typeof correctionChangeSchema>;

export const attendanceCorrectionSchema = z.object({
  id: z.string(),
  employee: refSchema,
  workDate: z.string(),
  timeZone: z.string(),
  changes: z.array(correctionChangeSchema),
  reason: z.enum(CORRECTION_REASONS),
  explanation: z.string(),
  status: z.enum(CORRECTION_STATUSES),
  requestedBy: z.string().nullable(),
  decidedBy: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionNote: z.string().nullable(),
  createdAt: z.string(),
  /** True when the signed-in person may approve or refuse it. */
  canDecide: z.boolean(),
});
export type AttendanceCorrection = z.infer<typeof attendanceCorrectionSchema>;

/** Minutes the zone is ahead of UTC at an instant (e.g. -360 for Chicago in winter). */
function zoneOffset(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return Math.round((Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute")) - Math.floor(at / 60_000) * 60_000) / 60_000);
}

/** The instant of a wall-clock time in a time zone: ("2026-12-10", "09:00", "America/Chicago") to ISO. */
export function zonedToIso(date: string, time: string, timeZone: string): string {
  const wall = Date.parse(`${date}T${time}:00Z`);
  // The offset at the guess may differ from the one at the result around a clock change: look twice.
  const guess = wall - zoneOffset(wall, timeZone) * 60_000;
  return new Date(wall - zoneOffset(guess, timeZone) * 60_000).toISOString();
}

// ---- My clock, the live board ----

/** GET /hr/me/attendance */
export const myAttendanceSchema = z.object({
  /** The server's time, so the clock shown does not depend on the device. */
  now: z.string(),
  timeZone: z.string(),
  /** False when the person may not clock (suspended, on leave, left). */
  canClock: z.boolean(),
  state: z.enum(CLOCK_STATES),
  /** When the current state began. */
  since: z.string().nullable(),
  allowed: z.array(z.enum(ATTENDANCE_KINDS)),
  schedule: z.object({ name: z.string(), start: z.string(), end: z.string() }).nullable(),
  /** The last two weeks, newest first. */
  days: z.array(attendanceDaySchema),
  corrections: z.array(attendanceCorrectionSchema),
  /** The privacy notice, to accept before clocking. Empty text: the CRM's own, which says how long photos are kept. */
  notice: z.object({ version: z.number().int(), text: z.string(), accepted: z.boolean(), photoDays: z.number().int() }),
});
export type MyAttendance = z.infer<typeof myAttendanceSchema>;

/** FINISHED: clocked out. EXPECTED: before the start time. LATE: should have started. ABSENT: the shift is over. NOT_IN: no schedule. */
export const BOARD_STATUSES = ["WORKING", "MEAL", "BREAK", "LATE", "ABSENT", "EXPECTED", "FINISHED", "ON_LEAVE", "DAY_OFF", "NOT_IN"] as const;
export type BoardStatus = (typeof BOARD_STATUSES)[number];

export const boardRowSchema = z.object({
  employee: employeeSummarySchema.pick({ id: true, employeeNumber: true, firstName: true, lastName: true, preferredName: true, name: true, jobTitle: true, department: true, hasPhoto: true, workArrangement: true }),
  status: z.enum(BOARD_STATUSES),
  since: z.string().nullable(),
  timeZone: z.string(),
  workDate: z.string(),
  schedule: z.object({ start: z.string(), end: z.string() }).nullable(),
  firstIn: z.string().nullable(),
  lateMinutes: z.number().int().nullable(),
  /** A punch today outside the allowed places, or without a location where one is expected. */
  placeIssue: z.enum(["OUTSIDE", "UNKNOWN"]).nullable(),
  /** Days of the past week left without a clock-out. */
  missingClockOuts: z.array(z.string()),
  pendingCorrections: z.number().int(),
  /** The latest punch today with a photo. */
  photoEventId: z.string().nullable(),
  /** The viewer may correct this employee's days. */
  canCorrect: z.boolean(),
  /** A break owed and not started yet, or a paid break running longer than allowed. */
  breakAlert: z.enum(["MEAL_DUE", "REST_DUE", "MEAL_LONG", "REST_LONG"]).nullable(),
});
export type BoardRow = z.infer<typeof boardRowSchema>;

/** GET /hr/attendance/board. `scope`: everyone (Attendance access) or the person's own team. */
export const attendanceBoardSchema = z.object({ now: z.string(), scope: z.enum(["all", "team"]), rows: z.array(boardRowSchema) });
export type AttendanceBoard = z.infer<typeof attendanceBoardSchema>;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, ERROR_CODES.date).refine((v) => !Number.isNaN(Date.parse(v)), ERROR_CODES.date);
/** GET /hr/attendance/days: at most 31 days. */
export const attendanceDaysQuerySchema = z
  .object({ from: day, to: day, employeeId: idSchema.optional() })
  .refine((v) => v.to >= v.from && Date.parse(v.to) - Date.parse(v.from) <= 31 * 86_400_000, { path: ["to"], message: ERROR_CODES.date });
export type AttendanceDaysQuery = z.input<typeof attendanceDaysQuerySchema>;

export const correctionListQuerySchema = z.object({ view: z.enum(["pending", "all"]).default("pending") });

// ---- Work locations ----

export const workLocationSchema = z.object({
  id: z.string(),
  name: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  radiusMeters: z.number().int(),
  /** Null: an office. Set: that employee's approved remote place. */
  employee: refSchema.nullable(),
  isActive: z.boolean(),
});
export type WorkLocation = z.infer<typeof workLocationSchema>;

const requiredCoordinate = (limit: number) =>
  z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number({ invalid_type_error: ERROR_CODES.required }).min(-limit, ERROR_CODES.invalid).max(limit, ERROR_CODES.invalid));
export const workLocationInputSchema = z.object({
  name: text(80),
  latitude: requiredCoordinate(90),
  longitude: requiredCoordinate(180),
  radiusMeters: z.coerce.number().int().min(30, ERROR_CODES.invalid).max(50_000, ERROR_CODES.invalid).default(150),
  employeeId: idSchema.nullish().transform((v) => v ?? null),
  isActive: z.boolean().default(true),
});
export type WorkLocationInput = z.input<typeof workLocationInputSchema>;
