"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { APPLICATION_AREAS, APPLICATION_STATUSES, APPLICATION_VIEWS, type ApplicationStatus } from "@kouland/contracts";
import { Icon } from "@kouland/ui";
import { useFormat, useLoad } from "@/admin/hooks";
import { APPLICATION_STATUS_TONE } from "@/admin/labels";
import { useCan } from "@/admin/session";
import { Badge, EmptyState, ErrorNotice, LoadingRows, PageHeader, Pagination, Select, rowLink } from "@/admin/ui";
import { api } from "@/lib/api";

const PAGE_SIZE = 25;
type View = (typeof APPLICATION_VIEWS)[number];

/** Job applications from the website's careers form, newest first. */
export default function RecruitmentPage() {
  const t = useTranslations("recruitment");
  const tc = useTranslations("common");
  const format = useFormat();
  const { can } = useCan();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [view, setView] = useState<View>("open");
  const [status, setStatus] = useState<ApplicationStatus | "">("");
  const [area, setArea] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => setPage(1), [q, view, status, area]);

  const list = useLoad(
    () => api.recruitment.list({ q: q || undefined, view, status: status || undefined, area: (area || undefined) as (typeof APPLICATION_AREAS)[number] | undefined, page, pageSize: PAGE_SIZE }),
    [q, view, status, area, page],
  );
  const counts = list.data?.counts;

  if (!can("RECRUITMENT", "VIEW")) return <ErrorNotice message={t("noAccess")} />;

  return (
    <>
      <PageHeader title={t("title")} subtitle={t("subtitle")} />

      {counts && (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {APPLICATION_STATUSES.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setStatus(status === value ? "" : value)}
              aria-pressed={status === value}
              className={`card px-4 py-3 text-left transition hover:-translate-y-0.5 ${status === value ? "border-brand ring-2 ring-brand/15" : ""}`}
            >
              <span className="block text-xs font-medium text-text-muted">{t(`status.${value}`)}</span>
              <span className="block font-display text-2xl font-extrabold tabular-nums">{counts[value] ?? 0}</span>
            </button>
          ))}
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="flex gap-1 overflow-x-auto border-b px-3 pt-2" role="tablist">
          {APPLICATION_VIEWS.map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={view === item && !status}
              onClick={() => {
                setView(item);
                setStatus("");
              }}
              className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold ${view === item && !status ? "border-brand text-text" : "border-transparent text-text-muted hover:text-text"}`}
            >
              {t(`views.${item}`)}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-3 border-b p-4">
          <div className="relative min-w-[14rem] flex-1">
            <label htmlFor="application-search" className="sr-only">
              {tc("search")}
            </label>
            <input id="application-search" type="search" className="input !pl-9" placeholder={t("searchPlaceholder")} value={search} onChange={(e) => setSearch(e.target.value)} />
            <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-faint" />
          </div>
          <Select id="application-area" value={area} onChange={setArea} className="!w-auto">
            <option value="">{t("anyArea")}</option>
            {APPLICATION_AREAS.map((value) => (
              <option key={value} value={value}>
                {t(`options.area.${value}`)}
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
          <EmptyState icon="briefcase" title={q || status || area ? t("noResults") : t("empty")} body={q || status || area ? undefined : t("emptyBody")} />
        ) : (
          <>
            <ul className="divide-y">
              {list.data.items.map((item) => (
                <li key={item.id} {...rowLink} className="group flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 hover:bg-surface-2/40">
                  <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-brand/10 text-sm font-bold text-brand-text" aria-hidden="true">
                    {item.fullName.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/admin/recruitment/${item.id}`} data-row-link className="font-semibold group-hover:text-brand-text">
                      {item.fullName}
                    </Link>
                    <p className="mt-0.5 truncate text-xs text-text-muted">
                      {[item.position, t(`options.area.${item.area}`), t(`options.experienceLevel.${item.experienceLevel}`), `${item.city}, ${item.country}`].join(" · ")}
                    </p>
                  </div>
                  <span className="flex flex-wrap items-center gap-3">
                    <Badge tone={APPLICATION_STATUS_TONE[item.status]}>{t(`status.${item.status}`)}</Badge>
                    <span className="hidden w-28 truncate text-xs text-text-muted md:inline">{item.assignee?.name ?? t("unassigned")}</span>
                    <span className="hidden w-24 text-right text-xs text-text-faint sm:inline">{format.date(item.createdAt)}</span>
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
