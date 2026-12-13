import { BUILT_IN_OVERTIME_RULES, overtimeRuleFor, readShifts, type TimesheetDay } from "@kouland/contracts";
import { applyOvertime, breakAlert, breakPolicyFor, dayFigures, periodFor, recentPeriods, totalsOf, weekStartOf, type BreakRule, type DayInput, type DayPunch } from "./timesheet-rules";

const UTC = "UTC";
const federal = BUILT_IN_OVERTIME_RULES[0]!;
const california = BUILT_IN_OVERTIME_RULES[1]!;

/** A day with only worked minutes, for the overtime pass. */
const worked = (date: string, minutes: number) => ({ date, workedMinutes: minutes, flags: [], leave: null }) as unknown as TimesheetDay;
const split = (days: TimesheetDay[]) => days.map((d) => [d.regularMinutes, d.overtimeMinutes, d.doubleMinutes]);

const policy = (patch: Partial<BreakRule>): BreakRule => ({
  name: "Policy",
  kind: "MEAL",
  paid: false,
  minutes: 30,
  maxPerDay: null,
  minShiftMinutes: 0,
  dueAfterMinutes: null,
  employmentTypes: [],
  country: null,
  region: null,
  isActive: true,
  ...patch,
});

function day(punches: Array<[DayPunch["kind"], string]>, patch: Partial<DayInput> = {}): ReturnType<typeof dayFigures> {
  const events = punches.map(([kind, time]) => ({ kind, at: `2026-12-07T${time}:00Z`, lateMinutes: kind === "CLOCK_IN" ? 0 : null }));
  const now = patch.now ?? new Date("2026-12-07T23:00:00Z");
  return dayFigures({
    date: "2026-12-07",
    shifts: readShifts(events, now).shifts,
    scheduleDays: [{ day: 1, start: "09:00", end: "17:00" }],
    grace: 5,
    timeZone: UTC,
    leave: null,
    policies: { MEAL: null, REST: null },
    pendingCorrection: false,
    today: "2026-12-10",
    now,
    ...patch,
  });
}

describe("pay periods", () => {
  it("counts weekly and every-two-weeks periods from the anchor", () => {
    expect(periodFor("2026-12-10", "BIWEEKLY", "2026-01-04")).toEqual({ start: "2026-12-06", end: "2026-12-19", frequency: "BIWEEKLY" });
    expect(periodFor("2026-12-20", "BIWEEKLY", "2026-01-04").start).toBe("2026-12-20");
    expect(periodFor("2026-12-10", "WEEKLY", "2026-01-04")).toEqual({ start: "2026-12-06", end: "2026-12-12", frequency: "WEEKLY" });
    // Before the anchor too.
    expect(periodFor("2025-12-31", "WEEKLY", "2026-01-04").start).toBe("2025-12-28");
  });

  it("splits months in halves, and lists recent periods newest first", () => {
    expect(periodFor("2026-02-20", "SEMIMONTHLY", "x")).toEqual({ start: "2026-02-16", end: "2026-02-28", frequency: "SEMIMONTHLY" });
    expect(periodFor("2026-12-15", "SEMIMONTHLY", "x").end).toBe("2026-12-15");
    expect(periodFor("2028-02-03", "MONTHLY", "x").end).toBe("2028-02-29");
    expect(recentPeriods("2026-12-10", "SEMIMONTHLY", "x", 3).map((p) => p.start)).toEqual(["2026-12-01", "2026-11-16", "2026-11-01"]);
  });

  it("finds the start of the workweek", () => {
    expect(weekStartOf("2026-12-10", 7)).toBe("2026-12-06"); // Thursday → Sunday
    expect(weekStartOf("2026-12-10", 1)).toBe("2026-12-07"); // → Monday
    expect(weekStartOf("2026-12-06", 7)).toBe("2026-12-06");
  });
});

describe("overtime", () => {
  const week = ["2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"];

  it("federal: only past 40 hours a week", () => {
    const days = week.map((d, i) => worked(d, i === 0 ? 0 : i === 6 ? 300 : 600)); // 5 × 10 h + 5 h
    const result = applyOvertime(days, federal, 7);
    expect(split(result)).toEqual([[0, 0, 0], [600, 0, 0], [600, 0, 0], [600, 0, 0], [600, 0, 0], [0, 600, 0], [0, 300, 0]]);
    expect(totalsOf(result)).toMatchObject({ regularMinutes: 2400, overtimeMinutes: 900 });
  });

  it("California: over 8 a day, double over 12, and daily overtime does not count toward 40", () => {
    const days = week.map((d, i) => worked(d, i === 0 ? 0 : i === 1 ? 780 : 540)); // 13 h, then 9 h × 5
    expect(split(applyOvertime(days, california, 7))).toEqual([
      [0, 0, 0],
      [480, 240, 60],
      [480, 60, 0],
      [480, 60, 0],
      [480, 60, 0],
      [480, 60, 0],
      [0, 540, 0], // 40 regular hours reached: all of Saturday is overtime
    ]);
  });

  it("California: the 7th day in a row is overtime, double after 8 hours", () => {
    const days = week.map((d, i) => worked(d, i === 6 ? 600 : 240));
    expect(split(applyOvertime(days, california, 7))[6]).toEqual([0, 480, 120]);
  });

  it("starts the count again each workweek, and pays everything regular without a rule", () => {
    const days = [...week, "2026-12-13"].map((d) => worked(d, 420)); // 8 × 7 h
    expect(split(applyOvertime(days, federal, 7)).slice(5)).toEqual([[300, 120, 0], [0, 420, 0], [420, 0, 0]]);
    expect(totalsOf(applyOvertime(days, null, 7)).overtimeMinutes).toBe(0);
  });

  it("picks the state rule, then the country rule, the workspace's own first", () => {
    expect(overtimeRuleFor("US", "CA", [])?.name).toBe("California");
    expect(overtimeRuleFor("US", "TX", [])?.name).toBe("United States (federal)");
    expect(overtimeRuleFor("FR", null, [])).toBeNull();
    const own = { ...federal, name: "Our CA rule", region: "CA" };
    expect(overtimeRuleFor("US", "CA", [own])?.name).toBe("Our CA rule");
  });
});

describe("a day's figures", () => {
  it("takes unpaid meals off and keeps paid breaks", () => {
    const d = day([
      ["CLOCK_IN", "09:00"],
      ["BREAK_START", "10:30"],
      ["BREAK_END", "10:40"],
      ["MEAL_START", "12:00"],
      ["MEAL_END", "12:30"],
      ["CLOCK_OUT", "17:00"],
    ]);
    expect(d).toMatchObject({ elapsedMinutes: 480, mealMinutes: 30, restMinutes: 10, paidBreakMinutes: 10, unpaidBreakMinutes: 30, workedMinutes: 450, flags: [] });
  });

  it("pays a paid break up to its length and flags a long one", () => {
    const rest = policy({ kind: "REST", paid: true, minutes: 10, maxPerDay: 1 });
    const d = day(
      [
        ["CLOCK_IN", "09:00"],
        ["BREAK_START", "10:00"],
        ["BREAK_END", "10:25"],
        ["BREAK_START", "15:00"],
        ["BREAK_END", "15:10"],
        ["CLOCK_OUT", "17:00"],
      ],
      { policies: { MEAL: null, REST: rest } },
    );
    // 10 of the first break paid; the rest of it and the whole 2nd break (over the daily limit) unpaid.
    expect(d).toMatchObject({ paidBreakMinutes: 10, unpaidBreakMinutes: 25, workedMinutes: 455 });
    expect(d.flags).toContain("BREAK_LONG");
  });

  it("flags a meal not taken in time, a short meal, lateness and leaving early", () => {
    const meal = policy({ minutes: 30, minShiftMinutes: 360, dueAfterMinutes: 300 });
    const late = day([["CLOCK_IN", "09:20"], ["MEAL_START", "14:30"], ["MEAL_END", "14:50"], ["CLOCK_OUT", "16:30"]], { policies: { MEAL: meal, REST: null } });
    expect(late.flags.sort()).toEqual(["EARLY_LEAVE", "MEAL_MISSED", "MEAL_SHORT"]);
    expect(late.earlyLeaveMinutes).toBe(30);
    // A short shift owes no meal.
    expect(day([["CLOCK_IN", "09:00"], ["CLOCK_OUT", "13:00"]], { policies: { MEAL: meal, REST: null } }).flags).toEqual(["EARLY_LEAVE"]);
  });

  it("marks absences, time off, missing clock-outs and days still running", () => {
    expect(day([]).flags).toEqual(["ABSENT"]);
    expect(day([], { leave: { name: "Vacation", paid: true } })).toMatchObject({ flags: [], leave: { minutes: 480, paid: true } });
    expect(day([], { today: "2026-12-07" }).flags).toEqual([]);
    const now = new Date("2026-12-08T12:00:00Z");
    expect(day([["CLOCK_IN", "09:00"]], { now }).flags).toContain("MISSING_PUNCH");
    expect(day([["CLOCK_IN", "09:00"]], { now: new Date("2026-12-07T11:00:00Z") })).toMatchObject({ elapsedMinutes: 120, flags: ["IN_PROGRESS"] });
  });
});

describe("break policies and alerts", () => {
  const employee = { taxCountry: "US", taxRegion: "CA", employmentType: "PART_TIME" };

  it("uses the most specific active policy", () => {
    const all = policy({ name: "Everyone" });
    const ca = policy({ name: "California", country: "US", region: "CA" });
    const off = policy({ name: "Off", country: "US", region: "CA", employmentTypes: ["PART_TIME"], isActive: false });
    const fullTime = policy({ name: "Full time", employmentTypes: ["FULL_TIME"] });
    expect(breakPolicyFor([all, ca, off, fullTime], "MEAL", employee)?.name).toBe("California");
    expect(breakPolicyFor([all, fullTime], "MEAL", employee)?.name).toBe("Everyone");
    expect(breakPolicyFor([all], "REST", employee)).toBeNull();
  });

  it("warns when a meal is due or a paid break runs long", () => {
    const meal = policy({ dueAfterMinutes: 300 });
    const rest = policy({ kind: "REST", paid: true, minutes: 10 });
    const shift = (kinds: Array<[DayPunch["kind"], string]>) => readShifts(kinds.map(([kind, t]) => ({ kind, at: `2026-12-07T${t}:00Z` })), new Date("2026-12-07T15:00:00Z")).shifts[0];
    const at = (t: string) => new Date(`2026-12-07T${t}:00Z`);
    expect(breakAlert(shift([["CLOCK_IN", "09:00"]]), { MEAL: meal, REST: rest }, at("13:00"))).toBeNull();
    expect(breakAlert(shift([["CLOCK_IN", "09:00"]]), { MEAL: meal, REST: rest }, at("14:10"))).toBe("MEAL_DUE");
    expect(breakAlert(shift([["CLOCK_IN", "09:00"], ["BREAK_START", "10:00"]]), { MEAL: meal, REST: rest }, at("10:15"))).toBe("REST_LONG");
  });
});
