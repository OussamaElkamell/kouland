"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { AUDIT_AREAS, type AuditEntry } from "@kouland/contracts";
import { HrTabs } from "@/admin/hr/hr-ui";
import { useFormat, useLoad, useUrlState } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { EmptyState, ErrorNotice, LoadingRows, PageHeader, Pagination, Select } from "@/admin/ui";
import { DateInput } from "@/components/date-input";
import { api } from "@/lib/api";

const PAGE_SIZE = 50;

/** Former employees too: their records are in the log. */
async function everyEmployee() {
  const first = await api.hr.employees({ view: "all", pageSize: 100 });
  const pages = Math.ceil(first.total / 100);
  const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => api.hr.employees({ view: "all", pageSize: 100, page: i + 2 })));
  return [first, ...rest].flatMap((page) => page.items);
}

/** Who saw or changed sensitive HR data, and when. Nothing here can be edited or deleted. */
export default function HrAuditPage() {
  const t = useTranslations("hrAudit");
  const th = useTranslations("hr");
  const { can } = useCan();
  const [url, setUrl] = useUrlState({ area: "", employeeId: "", from: "", to: "", page: "1" });
  const allowed = can("HR", "MANAGE");
  const log = useLoad(
    () => (allowed ? api.hr.audit({ area: url.area as "pay" | "", employeeId: url.employeeId, from: url.from, to: url.to, page: Number(url.page) || 1, pageSize: PAGE_SIZE }) : Promise.reject(new Error())),
    [allowed, url.area, url.employeeId, url.from, url.to, url.page],
  );
  const employees = useLoad(() => (allowed ? everyEmployee() : Promise.resolve([])), [allowed]);
  if (!allowed) return <ErrorNotice message={th("noAccess")} />;
  const areas = AUDIT_AREAS.filter((area) => area !== "pay" || can("PAYROLL", "VIEW"));

  return (
    <>
      <PageHeader title={th("title")} subtitle={t("subtitle")} />
      <HrTabs active="audit" />
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <div className="min-w-44 flex-1 sm:flex-none">
          <label htmlFor="audit-area" className="field-label">
            {t("what")}
          </label>
          <Select id="audit-area" value={url.area} onChange={(area) => setUrl({ area, page: "1" })}>
            <option value="">{t("everything")}</option>
            {areas.map((area) => (
              <option key={area} value={area}>
                {t(`area.${area}`)}
              </option>
            ))}
          </Select>
        </div>
        <div className="min-w-44 flex-1 sm:flex-none">
          <label htmlFor="audit-employee" className="field-label">
            {th("employee")}
          </label>
          <Select id="audit-employee" value={url.employeeId} onChange={(employeeId) => setUrl({ employeeId, page: "1" })}>
            <option value="">{t("everyone")}</option>
            {employees.data?.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="audit-from" className="field-label">
            {th("from")}
          </label>
          <DateInput id="audit-from" value={url.from} onChange={(from) => setUrl({ from, page: "1" })} />
        </div>
        <div>
          <label htmlFor="audit-to" className="field-label">
            {th("to")}
          </label>
          <DateInput id="audit-to" value={url.to} onChange={(to) => setUrl({ to, page: "1" })} />
        </div>
      </div>
      <section className="card overflow-hidden">
        {log.error ? (
          <div className="p-5">
            <ErrorNotice message={log.error.message} onRetry={log.reload} />
          </div>
        ) : !log.data ? (
          <LoadingRows rows={8} />
        ) : log.data.items.length === 0 ? (
          <EmptyState icon="shield" title={t("empty")} body={t("emptyBody")} />
        ) : (
          <>
            <ul className="divide-y">
              {log.data.items.map((entry) => (
                <Entry key={entry.id} entry={entry} />
              ))}
            </ul>
            <Pagination page={log.data.page} pageSize={log.data.pageSize} total={log.data.total} onPage={(page) => setUrl({ page: String(page) })} />
          </>
        )}
      </section>
    </>
  );
}

function Entry({ entry }: { entry: AuditEntry }) {
  const t = useTranslations("hrAudit");
  const format = useFormat();
  const details = useDetails()(entry);
  const key = `action.${entry.action.replace(/\./g, "_")}` as "action.employee_created";
  return (
    <li className="flex flex-col gap-1 px-5 py-3 text-sm sm:flex-row sm:items-start sm:gap-4">
      <time dateTime={entry.createdAt} className="w-44 flex-none text-xs tabular-nums text-text-muted sm:pt-0.5">
        {format.dateTime(entry.createdAt)}
      </time>
      <div className="min-w-0 flex-1">
        <p>
          <span className="font-semibold">{t.has(key) ? t(key) : entry.action}</span>
          {entry.employee && (
            <>
              {" · "}
              <Link href={`/admin/hr/employees/${entry.employee.id}`} className="hover:text-brand-text">
                {entry.employee.name}
              </Link>
            </>
          )}
        </p>
        {details && <p className="mt-0.5 break-words text-xs text-text-muted">{details}</p>}
      </div>
      <span className="flex-none text-xs text-text-muted sm:pt-0.5">{entry.actor ?? t("system")}</span>
    </li>
  );
}

/** The stored facts of an entry as a short line: dates, names, reasons, what changed. */
function useDetails() {
  const t = useTranslations("hrAudit");
  const th = useTranslations("hr");
  const tl = useTranslations("hr.leaveStatus");
  const format = useFormat();
  const isDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  return ({ action, details: d }: AuditEntry): string => {
    const parts: string[] = [];
    const text = (key: string) => (typeof d[key] === "string" && d[key] ? String(d[key]) : null);
    const status = (value: unknown) => {
      const key = `status.${String(value)}` as "status.ACTIVE";
      return th.has(key) ? th(key) : String(value);
    };
    for (const key of ["name", "number", "title", "type"]) if (text(key)) parts.push(text(key)!);
    if (action === "status.changed") parts.push(`${status(d.from)} → ${status(d.to)}`);
    else if (isDate(d.from) && isDate(d.to)) parts.push(d.from === d.to ? format.date(d.from) : `${format.date(d.from)} – ${format.date(d.to)}`);
    if (isDate(d.periodStart) && isDate(d.periodEnd)) parts.push(`${format.date(d.periodStart)} – ${format.date(d.periodEnd)}`);
    for (const key of ["workDate", "effectiveDate"]) if (isDate(d[key])) parts.push(format.date(d[key]));
    if (action !== "status.changed" && text("status") && tl.has(text("status") as "APPROVED")) parts.push(tl(text("status") as "APPROVED"));
    if (text("format")) parts.push(`${text("format")!.toUpperCase()}, ${t("rows", { count: Number(d.rows) })}`);
    if (typeof d.count === "number") parts.push(t(action === "retention.photos" ? "photosDeleted" : "documentsDeleted", { count: d.count }));
    if (Array.isArray(d.changed)) parts.push(d.changed.map((key) => (t.has(`setting.${String(key)}` as "setting.alerts") ? t(`setting.${String(key)}` as "setting.alerts") : String(key))).join(", "));
    if (typeof d.on === "boolean") parts.push(d.on ? t("on") : t("off"));
    if (typeof d.version === "number") parts.push(t("version", { version: d.version }));
    if (text("reason")) parts.push(text("reason")!);
    return parts.join(" · ");
  };
}
