"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { TimesheetPeriod } from "@kouland/contracts";
import { Select } from "@/admin/ui";
import { DateInput } from "@/components/date-input";
import { usePeriodLabel } from "./timesheet-ui";

interface Ref {
  id: string;
  name: string;
}
export interface RangeValue {
  from: string;
  to: string;
  departmentId: string;
  employeeId: string;
}

const iso = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** The first day of this month up to today, or the whole of an earlier month. */
export function monthRange(monthsAgo = 0): { from: string; to: string } {
  const now = new Date();
  const from = iso(new Date(now.getFullYear(), now.getMonth() - monthsAgo, 1));
  return { from, to: monthsAgo ? iso(new Date(now.getFullYear(), now.getMonth() - monthsAgo + 1, 0)) : iso(now) };
}

/** Dates (this month, last month, a pay period or chosen ones), department and employee: for the overview and the reports. */
export function RangeFilter({
  value,
  onChange,
  periods = [],
  departments,
  employees,
}: {
  value: RangeValue;
  onChange: (patch: Partial<RangeValue>) => void;
  periods?: TimesheetPeriod[];
  departments: Ref[];
  employees: Ref[];
}) {
  const t = useTranslations("hrReports");
  const th = useTranslations("hr");
  const label = usePeriodLabel();
  const [custom, setCustom] = useState(false);
  const ranges: Record<string, { from: string; to: string }> = { month: monthRange(), last: monthRange(1) };
  const known = [...new Map(periods.map((p) => [`${p.start}_${p.end}`, p])).entries()];
  for (const [key, p] of known) ranges[key] = { from: p.start, to: p.end };
  const match = Object.keys(ranges).find((key) => ranges[key]!.from === value.from && ranges[key]!.to === value.to);
  const chosen = custom || !match ? "custom" : match;

  return (
    <div className="mb-6 flex flex-wrap items-end gap-3">
      <div className="min-w-48 flex-1 sm:flex-none">
        <label htmlFor="range-dates" className="field-label">
          {t("dates")}
        </label>
        <Select
          id="range-dates"
          value={chosen}
          onChange={(key) => {
            setCustom(key === "custom");
            if (ranges[key]) onChange(ranges[key]);
          }}
        >
          <option value="month">{t("thisMonth")}</option>
          <option value="last">{t("lastMonth")}</option>
          {known.length > 0 && (
            <optgroup label={t("payPeriods")}>
              {known.map(([key, p]) => (
                <option key={key} value={key}>
                  {label(p)}
                </option>
              ))}
            </optgroup>
          )}
          <option value="custom">{t("customDates")}</option>
        </Select>
      </div>
      {chosen === "custom" && (
        <>
          <div>
            <label htmlFor="range-from" className="field-label">
              {t("from")}
            </label>
            <DateInput id="range-from" value={value.from} onChange={(from) => from && onChange({ from, ...(from > value.to ? { to: from } : {}) })} />
          </div>
          <div>
            <label htmlFor="range-to" className="field-label">
              {t("to")}
            </label>
            <DateInput id="range-to" value={value.to} min={value.from} onChange={(to) => to && onChange({ to, ...(to < value.from ? { from: to } : {}) })} />
          </div>
        </>
      )}
      {departments.length > 1 && (
        <div className="min-w-44 flex-1 sm:flex-none">
          <label htmlFor="range-department" className="field-label">
            {th("fields.department")}
          </label>
          <Select id="range-department" value={value.departmentId} onChange={(departmentId) => onChange({ departmentId })}>
            <option value="">{th("anyDepartment")}</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </div>
      )}
      {employees.length > 1 && (
        <div className="min-w-44 flex-1 sm:flex-none">
          <label htmlFor="range-employee" className="field-label">
            {th("employee")}
          </label>
          <Select id="range-employee" value={value.employeeId} onChange={(employeeId) => onChange({ employeeId })}>
            <option value="">{t("everyone")}</option>
            {employees.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
      )}
    </div>
  );
}
