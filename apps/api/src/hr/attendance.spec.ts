import { readShifts, zonedToIso, type AttendanceKind } from "@kouland/contracts";
import { allowedPlaces, checkPlace, deviceName, distanceMeters, fromFirstClockIn, lateness, localTime, notInStatus, shiftDate } from "./attendance-rules";

const p = (kind: AttendanceKind, at: string) => ({ kind, at });
const CHICAGO = "America/Chicago";
const WEEK = [1, 2, 3, 4, 5].map((day) => ({ day, start: "09:00", end: "17:00" }));
const NIGHT = [{ day: 4, start: "22:00", end: "06:00" }];

describe("reading punches as shifts", () => {
  const now = new Date("2026-12-10T23:00:00Z");

  it("follows a full day", () => {
    const day = [
      p("CLOCK_IN", "2026-12-10T15:00:00Z"),
      p("MEAL_START", "2026-12-10T18:00:00Z"),
      p("MEAL_END", "2026-12-10T18:30:00Z"),
      p("BREAK_START", "2026-12-10T20:00:00Z"),
      p("BREAK_END", "2026-12-10T20:10:00Z"),
      p("CLOCK_OUT", "2026-12-10T22:00:00Z"),
    ];
    expect(readShifts(day.slice(0, 1), now).state).toBe("WORKING");
    expect(readShifts(day.slice(0, 2), now).state).toBe("MEAL");
    expect(readShifts(day.slice(0, 4), now).state).toBe("BREAK");
    const full = readShifts(day, now);
    expect(full).toMatchObject({ state: "OUT", invalid: null });
    expect(full.shifts).toHaveLength(1);
    expect(full.shifts[0]).toMatchObject({ status: "CLOSED" });
  });

  it.each<[string, AttendanceKind[]]>([
    ["a second clock-in", ["CLOCK_IN", "CLOCK_IN"]],
    ["a meal before clocking in", ["MEAL_START"]],
    ["a return without a meal", ["CLOCK_IN", "MEAL_END"]],
    ["clocking out on a break", ["CLOCK_IN", "BREAK_START", "CLOCK_OUT"]],
    ["ending a meal as a break", ["CLOCK_IN", "MEAL_START", "BREAK_END"]],
    ["clocking out twice", ["CLOCK_IN", "CLOCK_OUT", "CLOCK_OUT"]],
  ])("finds %s", (_name, kinds) => {
    const events = kinds.map((kind, i) => p(kind, `2026-12-10T${15 + i}:00:00Z`));
    expect(readShifts(events, now).invalid).toBe(events[events.length - 1]);
  });

  it("closes a shift left open for more than 16 hours, so the next clock-in is accepted", () => {
    const events = [p("CLOCK_IN", "2026-12-09T15:00:00Z"), p("CLOCK_IN", "2026-12-10T15:00:00Z")];
    const result = readShifts(events, now);
    expect(result.invalid).toBeNull();
    expect(result.state).toBe("WORKING");
    expect(result.shifts.map((s) => s.status)).toEqual(["MISSING_OUT", "OPEN"]);
    expect(readShifts(events.slice(0, 1), now)).toMatchObject({ state: "OUT" });
  });

  it("drops the tail of a shift that began before the window, but not punches being checked", () => {
    const events = [p("MEAL_END", "2026-12-09T01:00:00Z"), p("CLOCK_OUT", "2026-12-09T02:00:00Z"), p("CLOCK_IN", "2026-12-10T15:00:00Z")];
    expect(fromFirstClockIn(events)).toHaveLength(1);
    expect(fromFirstClockIn(events, Date.parse("2026-12-09T01:30:00Z"))).toHaveLength(2);
  });
});

describe("dates and lateness in the employee's time zone", () => {
  it("uses the local date, not the server's", () => {
    expect(localTime(new Date("2026-12-11T03:30:00Z"), CHICAGO)).toEqual({ date: "2026-12-10", minutes: 21 * 60 + 30 });
    expect(localTime(new Date("2026-12-11T06:00:00Z"), CHICAGO)).toEqual({ date: "2026-12-11", minutes: 0 });
  });

  it("counts lateness after the grace period", () => {
    const late = (utc: string) => lateness(new Date(utc), CHICAGO, "2026-12-10", WEEK, 5);
    expect(late("2026-12-10T14:40:00Z")).toBe(0);
    expect(late("2026-12-10T15:05:00Z")).toBe(0);
    expect(late("2026-12-10T15:06:00Z")).toBe(6);
    expect(lateness(new Date("2026-12-12T16:00:00Z"), CHICAGO, "2026-12-12", WEEK, 5)).toBeNull();
  });

  it("gives an overnight shift to the day it started", () => {
    // Thursday 10 December, 22:00 to 06:00; it is Friday 01:00 in Chicago.
    const at = new Date("2026-12-11T07:00:00Z");
    expect(shiftDate(at, CHICAGO, NIGHT)).toBe("2026-12-10");
    expect(lateness(at, CHICAGO, "2026-12-10", NIGHT, 5)).toBe(180);
    expect(shiftDate(new Date("2026-12-11T13:00:00Z"), CHICAGO, NIGHT)).toBe("2026-12-11");
  });

  it("tells who is expected, late, absent or off", () => {
    const status = (utc: string, date = "2026-12-10") => notInStatus(new Date(utc), CHICAGO, date, WEEK, 5);
    expect(status("2026-12-10T14:00:00Z")).toBe("EXPECTED");
    expect(status("2026-12-10T16:00:00Z")).toBe("LATE");
    expect(status("2026-12-10T23:30:00Z")).toBe("ABSENT");
    expect(status("2026-12-12T16:00:00Z", "2026-12-12")).toBe("DAY_OFF");
    expect(notInStatus(new Date(), CHICAGO, "2026-12-10", [], 5)).toBe("NOT_IN");
  });

  it("turns a wall-clock time into an instant, across clock changes", () => {
    expect(zonedToIso("2026-12-10", "09:00", CHICAGO)).toBe("2026-12-10T15:00:00.000Z");
    expect(zonedToIso("2026-07-10", "09:00", CHICAGO)).toBe("2026-07-10T14:00:00.000Z");
    // Clocks change on 8 March 2026 at 02:00.
    expect(zonedToIso("2026-03-08", "01:30", CHICAGO)).toBe("2026-03-08T07:30:00.000Z");
    expect(zonedToIso("2026-03-08", "03:30", CHICAGO)).toBe("2026-03-08T08:30:00.000Z");
    expect(zonedToIso("2026-12-10", "09:00", "Africa/Tunis")).toBe("2026-12-10T08:00:00.000Z");
  });
});

describe("work locations", () => {
  const office = { name: "Tulsa office", latitude: 36.154, longitude: -95.9928, radiusMeters: 150 };
  const home = { name: "Home", latitude: 36.2, longitude: -95.9, radiusMeters: 100 };

  it("measures distances", () => {
    expect(distanceMeters({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 })).toBeCloseTo(111_195, -2);
  });

  it("accepts inside, flags outside and unknown, and checks nothing without places", () => {
    const at = (latitude: number, accuracy: number) => checkPlace([office], { latitude, longitude: -95.9928, accuracy }).placeStatus;
    expect(at(36.1545, 10)).toBe("INSIDE");
    expect(at(36.164, 10)).toBe("OUTSIDE");
    // About 220 m away: inside only thanks to the position's own error, which counts up to 100 m.
    expect(at(36.156, 10)).toBe("OUTSIDE");
    expect(at(36.156, 5000)).toBe("INSIDE");
    expect(at(37, 500_000)).toBe("OUTSIDE");
    expect(checkPlace([office], null).placeStatus).toBe("UNKNOWN");
    expect(checkPlace([], null).placeStatus).toBeNull();
  });

  it("chooses the places by work arrangement", () => {
    expect(allowedPlaces("OFFICE", [office], [])).toEqual([office]);
    expect(allowedPlaces("REMOTE", [office], [])).toEqual([]);
    expect(allowedPlaces("HYBRID", [office], [])).toEqual([]);
    expect(allowedPlaces("HYBRID", [office], [home])).toEqual([office, home]);
  });
});

it("names the device", () => {
  expect(deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36")).toBe("Chrome on Windows");
  expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone");
  expect(deviceName(null)).toBeNull();
});
