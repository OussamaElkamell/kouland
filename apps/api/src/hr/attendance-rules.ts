import { ATTENDANCE_KINDS, scheduleDayMinutes, type Punch, type ScheduleDay } from "@kouland/contracts";

/** Pure rules of the time clock (dates in a time zone, lateness, distances), tested in attendance.spec.ts. */

const DAY_MS = 86_400_000;

/** The calendar date and the minutes since midnight of an instant, in a time zone. */
export function localTime(at: Date, timeZone: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** The schedule's hours on a date (Monday = 1), or undefined on a day off. */
export function scheduleOn(days: ScheduleDay[], date: string): ScheduleDay | undefined {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
  return days.find((d) => d.day === weekday);
}

/** The day a shift starting now belongs to: today, or yesterday while yesterday's overnight shift is still running. */
export function shiftDate(at: Date, timeZone: string, days: ScheduleDay[]): string {
  const { date, minutes } = localTime(at, timeZone);
  const yesterday = addDays(date, -1);
  const before = scheduleOn(days, yesterday);
  return before && before.end < before.start && minutes < minutesOf(before.end) ? yesterday : date;
}

/** Minutes from the scheduled start of `workDate` to the instant (negative before it). */
export function minutesAfterStart(at: Date, timeZone: string, workDate: string, schedule: ScheduleDay): number {
  const { date, minutes } = localTime(at, timeZone);
  const days = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${workDate}T00:00:00Z`)) / DAY_MS);
  return days * 1440 + minutes - minutesOf(schedule.start);
}

/** Minutes late: 0 on time, early or within the grace period; null when nothing is scheduled that day. */
export function lateness(at: Date, timeZone: string, workDate: string, days: ScheduleDay[], grace: number): number | null {
  const schedule = scheduleOn(days, workDate);
  if (!schedule) return null;
  const minutes = minutesAfterStart(at, timeZone, workDate, schedule);
  return minutes <= grace ? 0 : minutes;
}

/** What someone who has not clocked in is: not due yet, late, or absent once the shift is over. */
export function notInStatus(at: Date, timeZone: string, workDate: string, days: ScheduleDay[], grace: number): "NOT_IN" | "DAY_OFF" | "EXPECTED" | "LATE" | "ABSENT" {
  if (days.length === 0) return "NOT_IN";
  const schedule = scheduleOn(days, workDate);
  if (!schedule) return "DAY_OFF";
  const minutes = minutesAfterStart(at, timeZone, workDate, schedule);
  return minutes <= grace ? "EXPECTED" : minutes < scheduleDayMinutes(schedule) ? "LATE" : "ABSENT";
}

/** Metres between two points on Earth. */
export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface Place {
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
}
export interface Position {
  latitude: number;
  longitude: number;
  accuracy: number | null;
}
export interface PlaceCheck {
  placeStatus: "INSIDE" | "OUTSIDE" | "UNKNOWN" | null;
  placeName: string | null;
  placeDistance: number | null;
}

/** A position's own error counts in the person's favour, up to this many metres. */
const MAX_ACCURACY_ALLOWANCE = 100;

/** Compares a position with the allowed places. No place: nothing to check (null). No position: UNKNOWN. */
export function checkPlace(places: Place[], position: Position | null): PlaceCheck {
  if (places.length === 0) return { placeStatus: null, placeName: null, placeDistance: null };
  if (!position) return { placeStatus: "UNKNOWN", placeName: null, placeDistance: null };
  const slack = Math.min(position.accuracy ?? 0, MAX_ACCURACY_ALLOWANCE);
  const nearest = places
    .map((place) => ({ place, distance: distanceMeters(place, position) }))
    .sort((a, b) => a.distance - a.place.radiusMeters - (b.distance - b.place.radiusMeters))[0]!;
  return {
    placeStatus: nearest.distance <= nearest.place.radiusMeters + slack ? "INSIDE" : "OUTSIDE",
    placeName: nearest.place.name,
    placeDistance: Math.round(nearest.distance),
  };
}

/**
 * The places checked for an employee: their own approved places, plus the offices for office staff. Hybrid staff are
 * only checked once one of their own places is approved (otherwise every day at home would be flagged).
 */
export function allowedPlaces<T extends Place>(arrangement: "OFFICE" | "REMOTE" | "HYBRID", offices: T[], own: T[]): T[] {
  if (arrangement === "OFFICE") return [...offices, ...own];
  if (arrangement === "REMOTE") return own;
  return own.length ? [...offices, ...own] : [];
}

/** "Chrome on Windows" from a browser's user agent. */
export function deviceName(userAgent: string | null): string | null {
  if (!userAgent) return null;
  const find = (names: Array<[RegExp, string]>) => names.find(([pattern]) => pattern.test(userAgent))?.[1];
  const browser = find([[/Edg\//, "Edge"], [/OPR\//, "Opera"], [/Firefox\/|FxiOS/, "Firefox"], [/Chrome\/|CriOS/, "Chrome"], [/Safari\//, "Safari"]]);
  const system = find([[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android"], [/Windows/, "Windows"], [/Mac OS X/, "Mac"], [/Linux/, "Linux"]]);
  return [browser, system].filter(Boolean).join(" on ") || null;
}

/** Oldest first; punches of the same instant in clock order. */
export function sortPunches<T extends Punch>(events: T[]): T[] {
  const time = (p: T) => new Date(p.at).getTime();
  return events.slice().sort((a, b) => time(a) - time(b) || ATTENDANCE_KINDS.indexOf(a.kind) - ATTENDANCE_KINDS.indexOf(b.kind));
}

/** Drops punches before `until` that come ahead of the first clock-in: the rest of a shift that began before the window. */
export function fromFirstClockIn<T extends Punch>(events: T[], until = Infinity): T[] {
  const first = events.findIndex((e) => e.kind === "CLOCK_IN" || new Date(e.at).getTime() >= until);
  return first < 0 ? [] : events.slice(first);
}
