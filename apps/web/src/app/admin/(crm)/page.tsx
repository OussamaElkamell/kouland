"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@kouland/ui";
import { AppointmentRow, TaskRow } from "@/admin/agenda/rows";
import { useFormat, useLoad } from "@/admin/hooks";
import { TICKET_PRIORITY_TONE, TICKET_STATUS_TONE } from "@/admin/labels";
import { useCan, useSession } from "@/admin/session";
import { Badge, EmptyState, ErrorNotice, LoadingRows, PageHeader, PlatformMark, Select, rowLink } from "@/admin/ui";
import { Bars, CheckRow, DashCard, Donut, KpiCard, Ring, RingFigures, Trend } from "@/admin/charts";
import { api } from "@/lib/api";

/**
 * The central workspace: business statistics, urgent tickets and tasks, upcoming appointments and recent
 * activity, filterable by platform. Each block appears only for people with access to that area.
 */
export default function DashboardPage() {
  const t = useTranslations("dashboard");
  const tc = useTranslations("common");
  const tStatus = useTranslations("status");
  const format = useFormat();
  const { user } = useSession();
  const { isAdmin } = useCan();
  const [platformId, setPlatformId] = useState("");
  const dashboard = useLoad(() => api.dashboard.get(platformId || undefined), [platformId]);
  const platforms = useLoad(() => api.platforms.list(), []);
  const d = dashboard.data;

  return (
    <>
      <PageHeader
        title={t("title", { name: user.name.split(" ")[0] ?? user.name })}
        subtitle={t("subtitle")}
        actions={
          user.platforms.length > 1 && (
            <Select id="dashboard-platform" value={platformId} onChange={setPlatformId} className="!w-auto">
              <option value="">{tc("allPlatforms")}</option>
              {user.platforms.map((platform) => (
                <option key={platform.id} value={platform.id}>
                  {platform.name}
                </option>
              ))}
            </Select>
          )
        }
      />

      {dashboard.error ? (
        <ErrorNotice message={dashboard.error.message} onRetry={dashboard.reload} />
      ) : !d ? (
        <div className="card">
          <LoadingRows rows={6} />
        </div>
      ) : (
        <div className={`flex flex-col gap-6 ${dashboard.loading ? "opacity-60" : ""}`}>
          <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(16rem,1fr))]">
            {d.customers && (
              <KpiCard
                icon="users"
                slot={1}
                href="/admin/customers"
                label={t("stats.customers")}
                value={format.number(d.customers.customers)}
                note={t("stats.prospects", { count: d.customers.prospects })}
                trend={<NewThisMonth count={d.customers.newThisMonth} previous={d.customers.newLastMonth} />}
              />
            )}
            {d.sales && (
              <KpiCard
                icon="chart"
                slot={2}
                href="/admin/sales"
                label={t("stats.openDeals")}
                value={format.number(d.sales.open)}
                note={d.sales.openValue.length ? d.sales.openValue.map((value) => format.money(value.amount, value.currency)).join(" · ") : t("stats.noValue")}
              />
            )}
            {d.tickets && (
              <KpiCard
                icon="ticket"
                slot={0}
                href="/admin/tickets"
                label={t("stats.activeTickets")}
                value={format.number(d.tickets.active)}
                note={t("stats.urgentTickets", { count: d.tickets.urgent })}
                trend={d.tickets.urgent > 0 ? <Badge tone="error">{t("stats.needsAction")}</Badge> : undefined}
              />
            )}
            {d.tasks && (
              <KpiCard
                icon="check"
                slot={4}
                href="/admin/agenda"
                label={t("stats.pendingTasks")}
                value={format.number(d.tasks.pending)}
                note={t("stats.overdue", { count: d.tasks.overdue })}
              />
            )}
          </div>

          {(d.sales || d.tickets) && (
            <div className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr))]">
              {d.sales && (
                <DashCard title={t("pipelineTitle")} href="/admin/sales" link={t("allDeals")}>
                  <Donut
                    slices={d.sales.byStatus.map((s) => ({ label: tStatus(`opportunity.${s.status}`), value: s.count }))}
                    total={format.number(d.sales.open)}
                    totalLabel={t("openOpportunities")}
                    emptyText={t("noOpenDeals")}
                  />
                </DashCard>
              )}
              {d.tickets && (
                <DashCard title={t("ticketsByStatus")} href="/admin/tickets" link={t("viewAll")}>
                  <div className="flex flex-col divide-y">
                    {d.tickets.byStatus.map((s) => (
                      <CheckRow
                        key={s.status}
                        icon="ticket"
                        href={`/admin/tickets?view=all&status=${s.status}`}
                        label={tStatus(`ticket.${s.status}`)}
                        sub={t("ticketCount", { count: s.count })}
                        badge={<Badge tone={s.count === 0 ? "neutral" : TICKET_STATUS_TONE[s.status]}>{format.number(s.count)}</Badge>}
                      />
                    ))}
                    <CheckRow
                      icon="users"
                      href="/admin/tickets?view=unassigned"
                      label={t("unassigned")}
                      sub={t("ticketCount", { count: d.tickets.unassigned })}
                      badge={<Badge tone={d.tickets.unassigned > 0 ? "warning" : "success"}>{d.tickets.unassigned > 0 ? format.number(d.tickets.unassigned) : t("none")}</Badge>}
                    />
                  </div>
                </DashCard>
              )}
              {d.tickets && (
                <DashCard title={t("resolutionTitle")}>
                  <Ring done={d.tickets.resolvedThisMonth} total={d.tickets.resolvedThisMonth + d.tickets.active} label={t("resolved")}>
                    <RingFigures
                      items={[
                        { label: t("resolved"), value: d.tickets.resolvedThisMonth },
                        { label: t("stillActive"), value: d.tickets.active },
                        { label: t("urgent"), value: d.tickets.urgent },
                      ]}
                    />
                  </Ring>
                </DashCard>
              )}
            </div>
          )}

          {(d.tickets || d.customers) && (
            <div className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr))]">
              {d.tickets && (
                <DashCard title={t("urgentTickets")} href="/admin/tickets" link={t("allTickets")}>
                  {d.tickets.urgentList.length === 0 ? (
                    <PanelEmpty icon="check" text={t("noUrgentTickets")} />
                  ) : (
                    <div className="-mx-5 overflow-x-auto">
                      <table className="w-full min-w-[34rem] text-sm">
                        <thead>
                          <tr className="border-y bg-surface-2/50 text-left text-xs font-semibold text-text-muted">
                            <th className="w-1/2 px-5 py-2.5">{t("table.ticket")}</th>
                            <th className="px-3 py-2.5">{t("table.assignee")}</th>
                            <th className="px-3 py-2.5">{t("table.priority")}</th>
                            <th className="px-5 py-2.5">{t("table.status")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {d.tickets.urgentList.map((ticket) => (
                            <tr key={ticket.id} {...rowLink} className="group cursor-pointer hover:bg-surface-2/40">
                              <td className="max-w-0 px-5 py-3">
                                <Link href={`/admin/tickets/${ticket.id}`} data-row-link title={ticket.subject} className="block truncate font-semibold group-hover:text-brand-text">
                                  <span className="mr-1.5 font-mono text-xs text-text-faint">#{ticket.number}</span>
                                  {ticket.subject}
                                </Link>
                              </td>
                              <td className="whitespace-nowrap px-3 py-3 text-text-muted">{ticket.assignee?.name ?? t("unassigned")}</td>
                              <td className="px-3 py-3">
                                <Badge tone={TICKET_PRIORITY_TONE[ticket.priority]}>{tStatus(`priority.${ticket.priority}`)}</Badge>
                              </td>
                              <td className="px-5 py-3">
                                <Badge tone={TICKET_STATUS_TONE[ticket.status]}>{tStatus(`ticket.${ticket.status}`)}</Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </DashCard>
              )}
              {d.customers && (
                <DashCard title={t("newCustomersTitle")}>
                  <Bars bars={d.customers.perMonth.map((m) => ({ label: format.month(`${m.month}-15`), value: m.count }))} format={(v) => format.number(v)} emptyText={t("noNewCustomers")} whole />
                </DashCard>
              )}
            </div>
          )}

          <div className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr))]">
            {d.tasks && (
              <Panel icon="clock" title={t("urgentTasks")} href="/admin/agenda" link={t("allTasks")}>
                {d.tasks.urgentList.length === 0 ? (
                  <PanelEmpty icon="check" text={t("noUrgentTasks")} />
                ) : (
                  <ul className="flex flex-col gap-3">
                    {d.tasks.urgentList.map((task) => (
                      <li key={task.id}>
                        <TaskRow task={task} href={`/admin/agenda?task=${task.id}`} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            )}
            {d.tasks && (
              <Panel icon="calendar" title={t("upcoming")} href="/admin/agenda?tab=appointments" link={t("allAppointments")}>
                {d.tasks.upcomingAppointments.length === 0 ? (
                  <PanelEmpty icon="calendar" text={t("noUpcoming")} />
                ) : (
                  <ul className="flex flex-col gap-3">
                    {d.tasks.upcomingAppointments.map((appointment) => (
                      <li key={appointment.id}>
                        <AppointmentRow appointment={appointment} href={`/admin/agenda?tab=appointments&appointment=${appointment.id}`} />
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            )}
            {d.recentActivity && (
              <Panel icon="bell" title={t("recentActivity")}>
                {d.recentActivity.length === 0 ? (
                  <PanelEmpty icon="bell" text={t("noActivity")} />
                ) : (
                  <ul className="flex flex-col divide-y">
                    {d.recentActivity.slice(0, 8).map((activity) => (
                      <li key={activity.id} className="py-2.5 text-sm first:pt-0 last:pb-0">
                        <Link href={`/admin/customers/${activity.customer.id}`} className="font-semibold hover:text-brand-text">
                          {activity.customer.name}
                        </Link>
                        <span className="text-text-muted"> · {t(`activity.${activity.type}`)}</span>
                        <span className="block text-xs text-text-faint">
                          {format.dateTime(activity.createdAt)}
                          {activity.user ? ` · ${activity.user.name}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            )}
          </div>

          {!d.customers && !d.sales && !d.tickets && !d.tasks && <EmptyState icon="lock" title={t("noAccess")} body={t("noAccessBody")} />}

          {platforms.data && platforms.data.length > 0 && (
            <div>
              <h2 className="mb-3 font-display text-lg font-bold">{t("platformsTitle")}</h2>
              <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {platforms.data.map((platform) => (
                  <li key={platform.id}>
                    <Link href={`/admin/p/${platform.slug}`} className="card card-hover group flex h-full items-center gap-3 p-4">
                      {/* The platform's logo, or its colour softly: a tinted circle around its dot. */}
                      {platform.logoUrl ? (
                        <PlatformMark platform={platform} size={36} dot={10} />
                      ) : (
                        <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full" style={{ background: `${platform.color}1f` }} aria-hidden="true">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ background: platform.color }} />
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-display font-bold">{platform.name}</span>
                        <span className="block truncate text-xs tabular-nums text-text-muted">
                          {t("platformCounts", { customers: platform.customerCount, opportunities: platform.opportunityCount })}
                        </span>
                      </span>
                      <Icon name="arrow" className="h-4 w-4 flex-none text-text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-brand-text" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {platforms.data && platforms.data.length === 0 && isAdmin && (
            <div className="card">
              <EmptyState icon="globe" title={t("noPlatforms")} body={t("noPlatformsAdmin")} action={<Link href="/admin/settings/platforms" className="btn btn-primary btn-sm">{t("addPlatform")}</Link>} />
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** New this month, with the change against last month. */
function NewThisMonth({ count, previous }: { count: number; previous: number }) {
  const t = useTranslations("dashboard");
  return <Trend value={count} previous={previous} label={t("stats.newThisMonth", { count })} />;
}

function Panel({ icon, title, href, link, children }: { icon: IconName; title: string; href?: string; link?: string; children: ReactNode }) {
  return (
    <section className="card flex flex-col p-5 sm:p-6">
      <div className="mb-4 flex items-center justify-between gap-3 border-b pb-4">
        <h2 className="flex items-center gap-2.5 font-display text-lg font-bold">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-surface-2 text-text-muted" aria-hidden="true">
            <Icon name={icon} className="h-4 w-4" />
          </span>
          {title}
        </h2>
        {href && link && (
          <Link href={href} className="group inline-flex items-center gap-1 text-sm font-semibold text-brand-text">
            {link}
            <Icon name="arrow" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

/** A panel with nothing to show: a quiet icon and one line, centred. */
function PanelEmpty({ icon, text }: { icon: IconName; text: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 py-4 text-center">
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-2 text-text-faint" aria-hidden="true">
        <Icon name={icon} className="h-5 w-5" />
      </span>
      <p className="text-sm text-text-muted">{text}</p>
    </div>
  );
}
