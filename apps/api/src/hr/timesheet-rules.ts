import {
  scheduleDayMinutes,
  type BreakKind,
  type OvertimeValues,
  type PayFrequency,
  type Punch,
  type ScheduleDay,
  type Shift,
  type TimesheetDay,
  type TimesheetFlag,
  type TimesheetPeriod,
  type TimesheetTotals,
} from "@kouland/contracts";
import { addDays, minutesAfterStart } from "./attendance-rules";

/** Pure rules of timesheets (pay periods, breaks, daily figures, overtime), tested in timesheet-rules.spec.ts. */

const DAY_MS = 86_400_000;
const MINUTE = 60_000;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
const lastOfMonth = (date: string) => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).toISOString().slice(0, 10);

// ---- Pay periods ----

/** The pay period containing a date. Weekly and every-two-weeks periods count from `anchor`, the first day of one. */
export function periodFor(date: string, frequency: PayFrequency, anchor: string): TimesheetPeriod {
  if (frequency === "WEEKLY" || frequency === "BIWEEKLY") {
    const length = frequency === "WEEKLY" ? 7 : 14;
    const start = addDays(anchor, Math.floor(daysBetween(anchor, date) / length) * length);
    return { start, end: addDays(start, length - 1), frequency };
  }
  const month = date.slice(0, 8);
  if (frequency === "MONTHLY") return { start: `${month}01`, end: lastOfMonth(date), frequency };
  return Number(date.slice(8, 10)) <= 15 ? { start: `${month}01`, end: `${month}15`, frequency } : { start: `${month}16`, end: lastOfMonth(date), frequency };
}

/** The period containing `today` and the `count - 1` before it, newest first. */
export function recentPeriods(today: string, frequency: PayFrequency, anchor: string, count: number): TimesheetPeriod[] {
  const periods = [periodFor(today, frequency, anchor)];
  while (periods.length < count) periods.push(periodFor(addDays(periods[periods.length - 1]!.start, -1), frequency, anchor));
  return periods;
}

/** The first day of the workweek containing a date (`workweekStart`: Monday = 1 … Sunday = 7). */
export function weekStartOf(date: string, workweekStart: number): string {
  return addDays(date, -((weekday(date) - workweekStart + 7) % 7));
}

export function datesFrom(start: string, end: string): string[] {
  const dates: string[] = [];
  for (let date = start; date <= end; date = addDays(date, 1)) dates.push(date);
  return dates;
}

// ---- Break policies ----

export interface BreakRule {
  name: string;
  kind: BreakKind;
  paid: boolean;
  minutes: number;
  maxPerDay: number | null;
  minShiftMinutes: number;
  dueAfterMinutes: number | null;
  employmentTypes: string[];
  country: string | null;
  region: string | null;
  isActive: boolean;
}

/** The most specific active policy of a kind for an employee: region, then country, then employment types. */
export function breakPolicyFor<T extends BreakRule>(policies: T[], kind: BreakKind, employee: { taxCountry: string; taxRegion: string | null; employmentType: string }): T | null {
  const score = (p: T) => (p.region ? 4 : 0) + (p.country ? 2 : 0) + (p.employmentTypes.length ? 1 : 0);
  const matches = policies.filter(
    (p) =>
      p.isActive &&
      p.kind === kind &&
      (p.country === null || p.country === employee.taxCountry) &&
      (p.region === null || p.region === employee.taxRegion) &&
      (p.employmentTypes.length === 0 || p.employmentTypes.includes(employee.employmentType)),
  );
  return matches.sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name))[0] ?? null;
}

// ---- One day ----

export interface DayPunch extends Punch {
  lateMinutes?: number | null;
}

export interface DayInput {
  date: string;
  /** The shifts that started that day, with their punches that count. */
  shifts: Array<Shift<DayPunch>>;
  /** The employee's schedule days ([] without a schedule). */
  scheduleDays: ScheduleDay[];
  grace: number;
  timeZone: string;
  leave: { name: string; paid: boolean } | null;
  policies: { MEAL: BreakRule | null; REST: BreakRule | null };
  pendingCorrection: boolean;
  /** Today in the employee's time zone: absences are only counted for days before it. */
  today: string;
  now: Date;
}

const at = (p: Punch) => (p.at instanceof Date ? p.at.getTime() : Date.parse(p.at));
const iso = (p: Punch | undefined) => (p ? new Date(at(p)).toISOString() : null);

interface BreakSpan {
  kind: BreakKind;
  /** Minutes from the clock-in to the start of the break. */
  offset: number;
  minutes: number;
}

/** The day's figures without overtime (regular = worked; the overtime pass splits it). */
export function dayFigures(input: DayInput): TimesheetDay {
  const flags = new Set<TimesheetFlag>();
  const schedule = input.scheduleDays.find((d) => d.day === weekday(input.date));
  const scheduledMinutes = schedule ? scheduleDayMinutes(schedule) : 0;
  let elapsed = 0;
  const breaks: BreakSpan[] = [];
  for (const shift of input.shifts) {
    const events = shift.events;
    const start = at(events[0]!);
    const end = shift.status === "CLOSED" ? at(events[events.length - 1]!) : shift.status === "OPEN" ? input.now.getTime() : at(events[events.length - 1]!);
    if (shift.status === "OPEN") flags.add("IN_PROGRESS");
    if (shift.status === "MISSING_OUT") flags.add("MISSING_PUNCH");
    elapsed += Math.max(0, end - start);
    let open: { kind: BreakKind; from: number } | null = null;
    for (const event of events) {
      if (event.kind === "MEAL_START" || event.kind === "BREAK_START") open = { kind: event.kind === "MEAL_START" ? "MEAL" : "REST", from: at(event) };
      else if ((event.kind === "MEAL_END" || event.kind === "BREAK_END") && open) {
        breaks.push({ kind: open.kind, offset: (open.from - start) / MINUTE, minutes: (at(event) - open.from) / MINUTE });
        open = null;
      }
    }
    // A break still running: up to now, or up to the last punch of a shift left open.
    if (open) breaks.push({ kind: open.kind, offset: (open.from - start) / MINUTE, minutes: Math.max(0, end - open.from) / MINUTE });
  }

  let paidBreak = 0;
  let unpaidBreak = 0;
  const elapsedMinutes = Math.round(elapsed / MINUTE);
  for (const kind of ["MEAL", "REST"] as const) {
    const policy = input.policies[kind];
    const spans = breaks.filter((b) => b.kind === kind);
    spans.forEach((span, index) => {
      // Without a policy: meals are unpaid, rest breaks paid.
      const paid = policy ? policy.paid && (policy.maxPerDay === null || index < policy.maxPerDay) : kind === "REST";
      const paidPart = paid ? (policy ? Math.min(span.minutes, policy.minutes) : span.minutes) : 0;
      paidBreak += paidPart;
      unpaidBreak += span.minutes - paidPart;
      if (policy?.paid && paid && span.minutes > policy.minutes + 0.5) flags.add("BREAK_LONG");
      if (policy && !policy.paid && kind === "MEAL" && span.minutes < policy.minutes - 0.5) flags.add("MEAL_SHORT");
    });
    // Owed only when the policy says so (a minimum shift or a due time): on a long enough shift, and before the due
    // time when there is one. Checked once the day is done.
    if (policy && (policy.minShiftMinutes > 0 || policy.dueAfterMinutes !== null) && input.shifts.length && !flags.has("IN_PROGRESS")) {
      const worked = elapsedMinutes - unpaidBreak;
      const owed = worked >= policy.minShiftMinutes && (policy.dueAfterMinutes === null || elapsedMinutes > policy.dueAfterMinutes);
      const first = spans[0];
      if (owed && (!first || (policy.dueAfterMinutes !== null && first.offset > policy.dueAfterMinutes))) flags.add(kind === "MEAL" ? "MEAL_MISSED" : "BREAK_MISSED");
    }
  }
  const paidBreakMinutes = Math.round(paidBreak);
  const unpaidBreakMinutes = Math.min(elapsedMinutes, Math.round(unpaidBreak));
  const workedMinutes = Math.max(0, elapsedMinutes - unpaidBreakMinutes);

  const first = input.shifts[0]?.events[0];
  const lastShift = input.shifts[input.shifts.length - 1];
  const lastOut = lastShift?.status === "CLOSED" ? lastShift.events[lastShift.events.length - 1] : undefined;
  const lateMinutes = first?.lateMinutes ?? 0;
  if (lateMinutes > 0) flags.add("LATE");
  let earlyLeaveMinutes = 0;
  if (schedule && lastOut) {
    const early = scheduledMinutes - minutesAfterStart(new Date(at(lastOut)), input.timeZone, input.date, schedule);
    if (early > input.grace) {
      earlyLeaveMinutes = early;
      flags.add("EARLY_LEAVE");
    }
  }

  // Time off counts the scheduled hours of the day; without a schedule, 8 hours on weekdays.
  const leave = input.leave
    ? { ...input.leave, minutes: input.scheduleDays.length ? scheduledMinutes : weekday(input.date) <= 5 ? 480 : 0 }
    : null;
  if (schedule && !input.shifts.length && !leave && input.date < input.today) flags.add("ABSENT");
  if (input.pendingCorrection) flags.add("PENDING_CORRECTION");

  return {
    date: input.date,
    schedule: schedule ? { start: schedule.start, end: schedule.end } : null,
    scheduledMinutes,
    firstIn: iso(first),
    lastOut: iso(lastOut),
    elapsedMinutes,
    mealMinutes: Math.round(breaks.filter((b) => b.kind === "MEAL").reduce((s, b) => s + b.minutes, 0)),
    restMinutes: Math.round(breaks.filter((b) => b.kind === "REST").reduce((s, b) => s + b.minutes, 0)),
    paidBreakMinutes,
    unpaidBreakMinutes,
    workedMinutes,
    regularMinutes: workedMinutes,
    overtimeMinutes: 0,
    doubleMinutes: 0,
    lateMinutes,
    earlyLeaveMinutes,
    leave,
    flags: [...flags],
  };
}

// ---- Overtime ----

/**
 * Splits each day's worked minutes into regular, overtime and double time. `days` must be in date order and start on
 * the first day of a workweek, so weekly totals are whole. Daily overtime first; then regular minutes past the weekly
 * threshold become overtime (daily overtime does not count toward it); with `seventhDay`, the 7th day worked in a row
 * in the workweek is overtime up to 8 hours and double time after. No rule (or exempt): everything is regular.
 */
export function applyOvertime(days: TimesheetDay[], rule: OvertimeValues | null, workweekStart: number): TimesheetDay[] {
  if (!rule) return days.map((d) => ({ ...d, regularMinutes: d.workedMinutes, overtimeMinutes: 0, doubleMinutes: 0 }));
  let weekRegular = 0;
  let streak = 0;
  return days.map((day) => {
    if (weekday(day.date) === workweekStart) {
      weekRegular = 0;
      streak = 0;
    }
    const worked = day.workedMinutes;
    streak = worked > 0 ? streak + 1 : 0;
    let regular = worked;
    let overtime = 0;
    let double = 0;
    if (rule.seventhDay && streak === 7) {
      overtime = Math.min(worked, 480);
      double = worked - overtime;
      regular = 0;
    } else {
      if (rule.doubleDailyMinutes !== null) double = Math.max(0, worked - rule.doubleDailyMinutes);
      if (rule.dailyMinutes !== null) overtime = Math.max(0, worked - double - rule.dailyMinutes);
      regular = worked - overtime - double;
    }
    if (rule.weeklyMinutes !== null && weekRegular + regular > rule.weeklyMinutes) {
      const over = Math.min(regular, weekRegular + regular - rule.weeklyMinutes);
      regular -= over;
      overtime += over;
    }
    weekRegular += regular;
    return { ...day, regularMinutes: regular, overtimeMinutes: overtime, doubleMinutes: double };
  });
}

export function totalsOf(days: TimesheetDay[]): TimesheetTotals {
  const sum = (pick: (d: TimesheetDay) => number) => days.reduce((s, d) => s + pick(d), 0);
  return {
    workedMinutes: sum((d) => d.workedMinutes),
    regularMinutes: sum((d) => d.regularMinutes),
    overtimeMinutes: sum((d) => d.overtimeMinutes),
    doubleMinutes: sum((d) => d.doubleMinutes),
    paidBreakMinutes: sum((d) => d.paidBreakMinutes),
    unpaidBreakMinutes: sum((d) => d.unpaidBreakMinutes),
    paidLeaveMinutes: sum((d) => (d.leave?.paid ? d.leave.minutes : 0)),
    unpaidLeaveMinutes: sum((d) => (d.leave && !d.leave.paid ? d.leave.minutes : 0)),
    daysWorked: days.filter((d) => d.workedMinutes > 0).length,
    lateDays: days.filter((d) => d.flags.includes("LATE")).length,
    absentDays: days.filter((d) => d.flags.includes("ABSENT")).length,
    flaggedDays: days.filter((d) => d.flags.length > 0).length,
  };
}

/** A break owed now and not started, or a paid break running too long: for the live board. */
export function breakAlert(
  shift: Shift<DayPunch> | undefined,
  policies: { MEAL: BreakRule | null; REST: BreakRule | null },
  now: Date,
): "MEAL_DUE" | "REST_DUE" | "MEAL_LONG" | "REST_LONG" | null {
  if (!shift || shift.status !== "OPEN") return null;
  const events = shift.events;
  const last = events[events.length - 1]!;
  const running = last.kind === "MEAL_START" ? "MEAL" : last.kind === "BREAK_START" ? "REST" : null;
  if (running) {
    const policy = policies[running];
    return policy?.paid && (now.getTime() - at(last)) / MINUTE > policy.minutes ? (running === "MEAL" ? "MEAL_LONG" : "REST_LONG") : null;
  }
  const minutes = (now.getTime() - at(events[0]!)) / MINUTE;
  for (const kind of ["MEAL", "REST"] as const) {
    const policy = policies[kind];
    const startKind = kind === "MEAL" ? "MEAL_START" : "BREAK_START";
    if (policy?.dueAfterMinutes != null && minutes > policy.dueAfterMinutes && !events.some((e) => e.kind === startKind)) return kind === "MEAL" ? "MEAL_DUE" : "REST_DUE";
  }
  return null;
}

/** "Is `date` inside one of these periods?" for locking corrections. */
export const insidePeriod = (date: string, period: { periodStart: string; periodEnd: string }) => date >= period.periodStart && date <= period.periodEnd;
