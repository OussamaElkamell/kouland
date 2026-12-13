"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { Timesheet, TimesheetFlag, TimesheetPeriod, TimesheetStatus, TimesheetTotals } from "@kouland/contracts";
import { Field, Textarea } from "@kouland/ui";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { Badge, ErrorNotice, FormError, LoadingRows, Modal, Select, type Tone } from "@/admin/ui";
import { api } from "@/lib/api";

export const TIMESHEET_TONE: Record<TimesheetStatus, Tone> = { OPEN: "neutral", SUBMITTED: "info", APPROVED: "success" };
const FLAG_TONE: Record<TimesheetFlag, Tone> = {
  MISSING_PUNCH: "error",
  IN_PROGRESS: "info",
  PENDING_CORRECTION: "info",
  ABSENT: "error",
  LATE: "warning",
  EARLY_LEAVE: "warning",
  MEAL_MISSED: "warning",
  MEAL_SHORT: "warning",
  BREAK_MISSED: "warning",
  BREAK_LONG: "warning",
};

/** 450 → "7 h 30", 0 → "—". */
export function useHours() {
  return (minutes: number, zero = "—") => {
    if (!minutes) return zero;
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
  };
}

/** "1 Dec – 15 Dec 2026" */
export function usePeriodLabel() {
  const format = useFormat();
  return (period: Pick<TimesheetPeriod, "start" | "end">) => `${format.date(period.start)} – ${format.date(period.end)}`;
}

export function TimesheetStatusBadge({ status }: { status: TimesheetStatus }) {
  const t = useTranslations("timesheets");
  return <Badge tone={TIMESHEET_TONE[status]}>{t(`status.${status}`)}</Badge>;
}

/** A period picker over the periods the API lists. */
export function PeriodSelect({ id, periods, value, onChange }: { id: string; periods: TimesheetPeriod[]; value: string; onChange: (start: string) => void }) {
  const t = useTranslations("timesheets");
  const label = usePeriodLabel();
  return (
    <Select id={id} value={value} onChange={onChange}>
      {periods.map((p, i) => (
        <option key={p.start} value={p.start}>
          {label(p)}
          {i === 0 ? ` (${t("current")})` : ""}
        </option>
      ))}
    </Select>
  );
}

export function TotalsGrid({ totals }: { totals: TimesheetTotals }) {
  const t = useTranslations("timesheets");
  const hours = useHours();
  const tiles = [
    { label: t("totals.worked"), value: hours(totals.workedMinutes, "0 h") },
    { label: t("totals.regular"), value: hours(totals.regularMinutes, "0 h") },
    { label: t("totals.overtime"), value: hours(totals.overtimeMinutes, "0 h"), strong: totals.overtimeMinutes > 0 },
    { label: t("totals.double"), value: hours(totals.doubleMinutes, "0 h"), strong: totals.doubleMinutes > 0 },
    { label: t("totals.paidLeave"), value: hours(totals.paidLeaveMinutes, "0 h") },
    { label: t("totals.unpaidBreaks"), value: hours(totals.unpaidBreakMinutes, "0 h") },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
      {tiles.map((tile) => (
        <div key={tile.label} className="rounded-xl border bg-surface p-3">
          <p className="text-xs text-text-muted">{tile.label}</p>
          <p className={`font-display text-xl font-extrabold tabular-nums ${tile.strong ? "text-brand-text" : ""}`}>{tile.value}</p>
        </div>
      ))}
    </div>
  );
}

/** Why a timesheet cannot be approved yet. */
export function Blockers({ blockers }: { blockers: Timesheet["blockers"] }) {
  const t = useTranslations("timesheets");
  if (blockers.length === 0) return null;
  return (
    <ul className="rounded-lg bg-warning/10 px-4 py-3 text-sm">
      {blockers.map((b) => (
        <li key={b}>{t(`blocker.${b}`)}</li>
      ))}
    </ul>
  );
}

/** The days of a timesheet, one row each. */
export function TimesheetDays({ sheet }: { sheet: Timesheet }) {
  const t = useTranslations("timesheets");
  const format = useFormat();
  const hours = useHours();
  const locale = useLocale();
  const weekday = (date: string) => new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full min-w-[46rem] text-sm">
        <thead>
          <tr className="border-b text-left text-xs uppercase tracking-wide text-text-faint">
            <th className="px-4 py-2.5 font-semibold">{t("day")}</th>
            <th className="px-3 py-2.5 font-semibold">{t("inOut")}</th>
            <th className="px-3 py-2.5 text-right font-semibold">{t("breaksColumn")}</th>
            <th className="px-3 py-2.5 text-right font-semibold">{t("totals.worked")}</th>
            <th className="px-3 py-2.5 text-right font-semibold">{t("totals.overtime")}</th>
            <th className="px-4 py-2.5 font-semibold">{t("notes")}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {sheet.days.map((d) => {
            const quiet = !d.workedMinutes && !d.leave && d.flags.length === 0;
            return (
              <tr key={d.date} className={quiet ? "text-text-faint" : ""}>
                <td className="whitespace-nowrap px-4 py-2.5">
                  <span className="font-semibold">{weekday(d.date)}</span> {format.date(d.date)}
                  {d.schedule && <span className="block text-xs text-text-faint">{`${d.schedule.start}–${d.schedule.end}`}</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                  {d.firstIn ? `${format.timeIn(d.firstIn, sheet.timeZone)} – ${d.lastOut ? format.timeIn(d.lastOut, sheet.timeZone) : "…"}` : "—"}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-text-muted">
                  {d.mealMinutes + d.restMinutes ? hours(d.mealMinutes + d.restMinutes) : "—"}
                  {d.unpaidBreakMinutes > 0 && <span className="block text-xs">{t("unpaid", { time: hours(d.unpaidBreakMinutes) })}</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{hours(d.workedMinutes)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                  {d.overtimeMinutes ? hours(d.overtimeMinutes) : "—"}
                  {d.doubleMinutes > 0 && <span className="block text-xs text-brand-text">{t("doubleShort", { time: hours(d.doubleMinutes) })}</span>}
                </td>
                <td className="min-w-[12rem] px-4 py-2.5">
                  <span className="flex flex-wrap gap-1">
                    {d.leave && <Badge tone="info">{`${d.leave.name}${d.leave.minutes ? ` · ${hours(d.leave.minutes)}` : ""}`}</Badge>}
                    {d.flags.map((flag) => (
                      <Badge key={flag} tone={FLAG_TONE[flag]}>
                        {flag === "LATE" ? t("flag.LATE", { minutes: d.lateMinutes }) : flag === "EARLY_LEAVE" ? t("flag.EARLY_LEAVE", { minutes: d.earlyLeaveMinutes }) : t(`flag.${flag}`)}
                      </Badge>
                    ))}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Who approved it, when it was sent or reopened, and the overtime rule used. */
export function TimesheetFacts({ sheet }: { sheet: Timesheet }) {
  const t = useTranslations("timesheets");
  const format = useFormat();
  const facts = [
    sheet.employee.overtimeExempt ? t("exempt") : sheet.ruleName ? t("rule", { name: sheet.ruleName }) : t("noRule"),
    sheet.submittedAt ? t("submittedOn", { date: format.dateTime(sheet.submittedAt) }) : null,
    sheet.approvedAt ? t("approvedBy", { name: sheet.approvedBy ?? "—", date: format.dateTime(sheet.approvedAt) }) : null,
    sheet.reopenedAt ? t("reopenedBy", { name: sheet.reopenedBy ?? "—", date: format.dateTime(sheet.reopenedAt), reason: sheet.reopenReason ?? "" }) : null,
  ].filter(Boolean);
  return <p className="text-xs text-text-muted">{facts.join(" · ")}</p>;
}

/** One employee's timesheet for a period, with approval and reopening. */
export function TimesheetDialog({ employeeId, period, onClose, onChanged }: { employeeId: string; period: string; onClose: () => void; onChanged: () => void }) {
  const t = useTranslations("timesheets");
  const tc = useTranslations("common");
  const sheet = useLoad(() => api.hr.timesheet(employeeId, period), [employeeId, period]);
  const action = useSubmit();
  const label = usePeriodLabel();
  const [reopening, setReopening] = useState(false);
  const [reason, setReason] = useState("");
  const s = sheet.data;

  async function approve() {
    const done = await action.submit(() => api.hr.approveTimesheet(employeeId, { period }));
    if (done) {
      sheet.setData(done);
      onChanged();
    }
  }
  async function reopen() {
    const done = await action.submit(() => api.hr.reopenTimesheet(employeeId, { period, reason }));
    if (done) {
      sheet.setData(done);
      setReopening(false);
      setReason("");
      onChanged();
    }
  }

  const footer = s && (
    <>
      <button type="button" className="btn btn-ghost" onClick={onClose}>
        {tc("close")}
      </button>
      {s.canReopen && !reopening && (
        <button type="button" className="btn btn-outline" onClick={() => setReopening(true)}>
          {t("reopen")}
        </button>
      )}
      {reopening && (
        <button type="button" className="btn btn-primary" disabled={action.pending || !reason.trim()} onClick={() => void reopen()}>
          {t("reopenConfirm")}
        </button>
      )}
      {s.canApprove && (
        <button type="button" className="btn btn-primary" disabled={action.pending} onClick={() => void approve()}>
          {t("approve")}
        </button>
      )}
    </>
  );

  return (
    <Modal open onClose={onClose} wide title={s ? `${s.employee.name} · ${label(s.period)}` : t("title")} footer={footer || undefined}>
      {sheet.error ? (
        <ErrorNotice message={sheet.error.message} onRetry={sheet.reload} />
      ) : !s ? (
        <LoadingRows rows={6} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <TimesheetStatusBadge status={s.status} />
            <TimesheetFacts sheet={s} />
          </div>
          <FormError message={action.formError} />
          {s.status !== "APPROVED" && <Blockers blockers={s.blockers} />}
          <TotalsGrid totals={s.totals} />
          <TimesheetDays sheet={s} />
          {reopening && (
            <Field htmlFor="reopen-reason" label={t("reopenReason")} hint={t("reopenHint")}>
              <Textarea id="reopen-reason" rows={2} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
            </Field>
          )}
        </div>
      )}
    </Modal>
  );
}
