import assert from "node:assert/strict";
import { test } from "node:test";
import { HR_ALERT_TYPES, hrAlertText } from "./hr-alerts";
import { hrDashboardQuerySchema, hrReportQuerySchema } from "./hr-reports";

/** The variants and decisions each notification can carry. */
const VARIANTS: Partial<Record<string, string[]>> = {
  CLOCK_EVENT: ["CLOCK_IN", "MEAL_START", "MEAL_END", "BREAK_START", "BREAK_END", "CLOCK_OUT"],
  LATE_ARRIVAL: ["self", "team"],
  MISSED_CLOCK_OUT: ["soon", "self", "team"],
  BREAK_OVERDUE: ["MEAL_DUE", "REST_DUE", "MEAL_LONG", "REST_LONG"],
  CORRECTION_DECIDED: ["APPROVED", "REFUSED"],
  TIMESHEET_DECIDED: ["APPROVED", "REOPENED"],
  LEAVE_DECIDED: ["APPROVED", "REFUSED"],
  REIMBURSEMENT_DECIDED: ["APPROVED", "REFUSED"],
};

test("every HR notification has a sentence in each language", () => {
  const data = { who: "Eve", title: "Vacation", date: "2026-12-08", from: "2026-11-22", to: "2026-12-05", start: "09:00", end: "17:00", time: "09:00" };
  for (const type of HR_ALERT_TYPES)
    for (const variant of type === "PAYROLL_STATUS" ? ["PREPARED", "APPROVED", "RETURNED"] : (VARIANTS[type] ?? [""]))
      for (const locale of ["en", "fr", "es"] as const) {
        const text = hrAlertText(type, { ...data, variant: type.endsWith("DECIDED") || type === "PAYROLL_STATUS" ? "" : variant, status: variant }, locale);
        assert.ok(text.length > 8 && !/[{}]|undefined/.test(text), `${type} ${variant} ${locale}: "${text}"`);
      }
});

test("the overview and the attendance report cover at most 93 days", () => {
  assert.equal(hrDashboardQuerySchema.safeParse({ from: "2026-01-01", to: "2026-04-03" }).success, true);
  assert.equal(hrDashboardQuerySchema.safeParse({ from: "2026-01-01", to: "2026-04-04" }).success, false);
  assert.equal(hrDashboardQuerySchema.safeParse({ from: "2026-01-02", to: "2026-01-01" }).success, false);
  assert.equal(hrReportQuerySchema.safeParse({ from: "2026-01-01", to: "2026-12-31" }).success, true);
  assert.equal(hrReportQuerySchema.safeParse({ from: "2026-01-01", to: "2027-06-01" }).success, false);
});
