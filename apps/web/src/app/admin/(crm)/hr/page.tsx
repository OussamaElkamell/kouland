"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { EMPLOYEE_VIEWS } from "@kouland/contracts";
import { Icon } from "@kouland/ui";
import { EMPLOYEE_STATUS_TONE, HrTabs } from "@/admin/hr/hr-ui";
import { useFormat, useLoad } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { Badge, EmptyState, ErrorNotice, LoadingRows, PageHeader, Pagination, Select, rowLink } from "@/admin/ui";
import { api } from "@/lib/api";

/** HR: Kouland's employees. */
export default function EmployeesPage() {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const format = useFormat();
  const { can } = useCan();
  const departments = useLoad(() => api.departments.list(), []);
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [view, setView] = useState<(typeof EMPLOYEE_VIEWS)[number]>("current");
  const [department, setDepartment] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => setPage(1), [q, view, department]);

  const list = useLoad(() => api.hr.employees({ q: q || undefined, view, departmentId: department || undefined, page, pageSize: 25 }), [q, view, department, page]);

  if (!can("HR", "VIEW")) return <ErrorNotice message={t("noAccess")} />;
  const add = can("HR", "EDIT") && (
    <Link href="/admin/hr/employees/new" className="btn btn-primary btn-sm">
      <Icon name="plus" className="h-4 w-4" />
      {t("addEmployee")}
    </Link>
  );

  return (
    <>
      <PageHeader title={t("title")} subtitle={t("subtitle")} actions={add} />
      <HrTabs active="employees" />
      <div className="card overflow-hidden">
        <div className="flex gap-1 overflow-x-auto border-b px-3 pt-2" role="tablist">
          {EMPLOYEE_VIEWS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={view === item}
              onClick={() => setView(item)}
              className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold ${view === item ? "border-brand text-text" : "border-transparent text-text-muted hover:text-text"}`}
            >
              {t(`views.${item}`)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-3 border-b p-4">
          <div className="relative min-w-[14rem] flex-1">
            <label htmlFor="employee-search" className="sr-only">
              {tc("search")}
            </label>
            <input id="employee-search" type="search" className="input !pl-9" placeholder={t("searchPlaceholder")} value={search} onChange={(e) => setSearch(e.target.value)} />
            <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-faint" />
          </div>
          <Select id="employee-department" value={department} onChange={setDepartment} className="!w-auto">
            <option value="">{t("anyDepartment")}</option>
            {(departments.data ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </div>
        {list.error ? (
          <div className="p-4">
            <ErrorNotice message={list.error.message} onRetry={list.reload} />
          </div>
        ) : !list.data ? (
          <LoadingRows rows={6} />
        ) : list.data.items.length === 0 ? (
          <EmptyState icon="idcard" title={q || department ? t("noResults") : t("empty")} body={q || department ? undefined : t("emptyBody")} action={!q && !department ? add || undefined : undefined} />
        ) : (
          <>
            <ul className="divide-y">
              {list.data.items.map((e) => (
                <li key={e.id} {...rowLink} className="group flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 hover:bg-surface-2/40">
                  <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-brand/10 text-sm font-bold text-brand-text" aria-hidden="true">
                    {e.firstName.slice(0, 1).toUpperCase()}
                    {e.lastName.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/admin/hr/employees/${e.id}`} data-row-link className="font-semibold group-hover:text-brand-text">
                      {e.name}
                    </Link>
                    <p className="mt-0.5 truncate text-xs text-text-muted">{[e.jobTitle, e.department?.name, e.manager ? t("reportsTo", { name: e.manager.name }) : null].filter(Boolean).join(" · ")}</p>
                  </div>
                  <span className="flex flex-wrap items-center gap-3">
                    <span className="hidden text-xs text-text-muted md:inline">{t(`employmentType.${e.employmentType}`)}</span>
                    <Badge tone={EMPLOYEE_STATUS_TONE[e.status]}>{t(`status.${e.status}`)}</Badge>
                    <span className="hidden w-28 text-right text-xs text-text-faint sm:inline">{t("since", { date: format.date(e.startDate) })}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="border-t p-4">
              <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
            </div>
          </>
        )}
      </div>
    </>
  );
}
