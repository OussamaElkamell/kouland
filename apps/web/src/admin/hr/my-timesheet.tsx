"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Blockers, PeriodSelect, TimesheetDays, TimesheetFacts, TimesheetStatusBadge, TotalsGrid } from "@/admin/hr/timesheet-ui";
import { Section } from "@/admin/hr/hr-ui";
import { useLoad, useSubmit } from "@/admin/hooks";
import { ErrorNotice, FormError, LoadingRows } from "@/admin/ui";
import { api } from "@/lib/api";

/** My HR: the employee's timesheet for a pay period, and sending it to their manager once the period ends. */
export function MyTimesheet() {
  const t = useTranslations("timesheets");
  const [period, setPeriod] = useState<string | undefined>(undefined);
  const [showDays, setShowDays] = useState(false);
  const sheet = useLoad(() => api.hr.myTimesheet(period), [period]);
  const send = useSubmit();
  const s = sheet.data;
  // Not an employee, or nothing to show: the time clock already says so.
  if (sheet.error?.status === 404) return null;

  async function submit() {
    if (!s) return;
    const done = await send.submit(() => api.hr.submitTimesheet({ period: s.period.start }));
    if (done) void sheet.reload();
  }

  return (
    <Section
      title={t("mine")}
      actions={
        s && (
          <div className="flex flex-wrap items-center gap-2">
            <PeriodSelect id="my-period" periods={s.periods} value={s.period.start} onChange={setPeriod} />
            {s.canSubmit && (
              <button type="button" className="btn btn-primary btn-sm" disabled={send.pending} onClick={() => void submit()}>
                {t("send")}
              </button>
            )}
          </div>
        )
      }
    >
      {sheet.error ? (
        <ErrorNotice message={sheet.error.message} onRetry={sheet.reload} />
      ) : !s ? (
        <LoadingRows rows={2} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <TimesheetStatusBadge status={s.status} />
            <TimesheetFacts sheet={s} />
          </div>
          <FormError message={send.formError} />
          {s.status === "OPEN" && !s.blockers.includes("NOT_OVER") && <Blockers blockers={s.blockers} />}
          <TotalsGrid totals={s.totals} />
          <button type="button" className="self-start text-sm font-semibold text-brand-text hover:underline" aria-expanded={showDays} onClick={() => setShowDays((v) => !v)}>
            {showDays ? t("hideDays") : t("showDays")}
          </button>
          {showDays && <TimesheetDays sheet={s} />}
          <p className="field-hint">{s.status === "APPROVED" ? t("approvedHint") : t("mineHint")}</p>
        </div>
      )}
    </Section>
  );
}
