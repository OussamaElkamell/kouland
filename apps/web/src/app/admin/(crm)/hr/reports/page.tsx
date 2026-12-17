"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { HrReport, HrReportKind, PaperSize } from "@kouland/contracts";
import { Icon } from "@kouland/ui";
import { HrTabs, useMoney } from "@/admin/hr/hr-ui";
import { monthRange, RangeFilter } from "@/admin/hr/range-filter";
import { useFormat, useLoad, useUrlState } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { EmptyState, ErrorNotice, LoadingRows, PageHeader, Select } from "@/admin/ui";
import { api } from "@/lib/api";

/** The rest is in the files. */
const PREVIEW_ROWS = 100;

/**
 * Attendance, timesheet and payroll reports: a preview, and the same as CSV or PDF. People with Attendance or Payroll
 * access see the whole workspace; managers and department heads get attendance and timesheets of their team.
 */
export default function HrReportsPage() {
  const t = useTranslations("hrReports");
  const th = useTranslations("hr");
  const ta = useTranslations("attendance");
  const { can } = useCan();
  const seesAll = can("ATTENDANCE", "VIEW") || can("PAYROLL", "VIEW") || can("HR", "VIEW");
  const [url, setUrl] = useUrlState({ kind: "", ...monthRange(), departmentId: "", employeeId: "" });
  const [size, setSize] = useState<PaperSize>("letter");
  const options = useLoad(() => api.hr.reportOptions(), []);
  const kinds = options.data?.kinds ?? [];
  const kind = kinds.find((k) => k === url.kind) ?? kinds[0];
  const query = { from: url.from, to: url.to, departmentId: url.departmentId, employeeId: url.employeeId };
  const report = useLoad(() => (kind ? api.hr.report(kind, query) : Promise.resolve(null)), [kind, url.from, url.to, url.departmentId, url.employeeId]);

  if (options.error) return <ErrorNotice message={options.error.status === 403 ? ta("noAccess") : options.error.message} onRetry={options.error.status === 403 ? undefined : options.reload} />;
  const tooLong = report.error?.status === 400;

  return (
    <>
      <PageHeader title={seesAll ? th("title") : t("teamTitle")} subtitle={t(seesAll ? "subtitle" : "teamSubtitle")} back={seesAll ? undefined : { href: "/admin/hr/attendance", label: ta("teamTitle") }} />
      {seesAll && <HrTabs active="reports" />}
      {!options.data || !kind ? (
        <LoadingRows rows={6} />
      ) : (
        <>
          <div className="mb-5 flex flex-wrap gap-2">
            {kinds.map((k) => (
              <button key={k} type="button" aria-pressed={k === kind} onClick={() => setUrl({ kind: k })} className={`btn btn-sm ${k === kind ? "btn-secondary" : "btn-outline"}`}>
                {t(`kind.${k}`)}
              </button>
            ))}
          </div>
          <p className="mb-4 max-w-3xl text-sm text-text-muted">{t(`about.${kind}`)}</p>
          <RangeFilter value={query} onChange={setUrl} departments={options.data.departments} employees={options.data.employees} />
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4">
              <p className="text-sm text-text-muted">{report.data && !report.error ? t("lines", { count: report.data.rows.length }) : ""}</p>
              <div className="flex flex-wrap items-center gap-2">
                <label htmlFor="report-paper" className="sr-only">
                  {t("paperSize")}
                </label>
                <Select id="report-paper" value={size} onChange={(v) => setSize(v as PaperSize)} className="!w-auto !py-1.5 text-sm">
                  <option value="letter">Letter</option>
                  <option value="a4">A4</option>
                </Select>
                <Download href={api.hr.reportUrl(kind, { ...query, size }, "pdf")} label="PDF" off={!report.data?.rows.length || !!report.error} />
                <Download href={api.hr.reportUrl(kind, query, "csv")} label="CSV" off={!report.data?.rows.length || !!report.error} />
              </div>
            </div>
            {report.error ? (
              <div className="p-5">
                <ErrorNotice message={tooLong ? t(kind === "attendance" ? "tooLongAttendance" : "tooLong") : report.error.message} onRetry={tooLong ? undefined : report.reload} />
              </div>
            ) : !report.data || report.data.kind !== kind ? (
              <LoadingRows rows={6} />
            ) : report.data.rows.length === 0 ? (
              <EmptyState icon="document" title={t("empty")} body={t("emptyBody")} />
            ) : (
              <ReportTable report={report.data} kind={kind} />
            )}
          </section>
        </>
      )}
    </>
  );
}

function Download({ href, label, off }: { href: string; label: string; off: boolean }) {
  const t = useTranslations("hrReports");
  if (off) {
    return (
      <button type="button" className="btn btn-outline btn-sm" disabled>
        <Icon name="document" className="h-4 w-4" />
        {label}
      </button>
    );
  }
  return (
    <a href={href} className="btn btn-outline btn-sm" aria-label={t("download", { format: label })}>
      <Icon name="document" className="h-4 w-4" />
      {label}
    </a>
  );
}

function ReportTable({ report, kind }: { report: HrReport; kind: HrReportKind }) {
  const t = useTranslations("hrReports");
  const format = useFormat();
  const money = useMoney();
  const shown = (value: string | number | null, type: HrReport["columns"][number]["type"], currency?: string) => {
    if (value === null || value === "") return "";
    if (typeof value === "string") return type === "date" ? format.date(value) : value;
    if (type === "money") return money(value, currency);
    if (type === "minutes" && value === 0) return "";
    return type === "hours" ? value.toFixed(2) : format.number(value);
  };
  const numeric = (type: HrReport["columns"][number]["type"]) => type !== "text" && type !== "date";
  const line = (row: HrReport["rows"][number], index: number, strong: boolean) => (
    <tr key={`${strong ? "t" : "r"}${index}`} className={strong ? "border-t-2 font-bold" : "hover:bg-surface-2/40"}>
      {report.columns.map((column, i) => (
        <td key={column.key} className={`whitespace-nowrap px-3 py-2.5 first:pl-5 last:pr-5 ${numeric(column.type) ? "text-right tabular-nums" : ""}`}>
          {shown(row[i] ?? null, column.type, report.currencies[strong ? report.rows.length + index : index])}
        </td>
      ))}
    </tr>
  );
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" aria-label={t(`kind.${kind}`)}>
          <thead>
            <tr className="border-b bg-surface-2/50 text-left text-xs font-semibold text-text-muted">
              {report.columns.map((column) => (
                <th key={column.key} className={`whitespace-nowrap px-3 py-2.5 first:pl-5 last:pr-5 ${numeric(column.type) ? "text-right" : ""}`}>
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {report.rows.slice(0, PREVIEW_ROWS).map((row, i) => line(row, i, false))}
            {report.totals.map((row, i) => line(row, i, true))}
          </tbody>
        </table>
      </div>
      {report.rows.length > PREVIEW_ROWS && <p className="border-t px-5 py-3 text-sm text-text-muted">{t("more", { shown: PREVIEW_ROWS, total: report.rows.length })}</p>}
    </>
  );
}
