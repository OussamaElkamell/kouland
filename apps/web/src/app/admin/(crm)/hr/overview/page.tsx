"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import type { BoardStatus, HrDashboard } from "@kouland/contracts";
import { Bars, CheckRow, DashCard, Donut, KpiCard, Ring, RingFigures, Trend } from "@/admin/charts";
import { HrTabs } from "@/admin/hr/hr-ui";
import { useLineName } from "@/admin/hr/payroll-ui";
import { useFormat, useLoad } from "@/admin/hooks";
import { Badge, ErrorNotice, LoadingRows, PageHeader, rowLink } from "@/admin/ui";
import { api } from "@/lib/api";

/**
 * HR at a glance: headcount, pay of the last pay run (Payroll access), today's attendance (Attendance access), time
 * off, and what is waiting for someone.
 */
export default function HrOverviewPage() {
  const t = useTranslations("hrDashboard");
  const th = useTranslations("hr");
  const dashboard = useLoad(() => api.hr.dashboard(), []);
  const d = dashboard.data;
  return (
    <>
      <PageHeader title={th("title")} subtitle={t("subtitle")} />
      <HrTabs active="overview" />
      {dashboard.error ? (
        <ErrorNotice message={dashboard.error.message} onRetry={dashboard.reload} />
      ) : !d ? (
        <div className="card">
          <LoadingRows rows={6} />
        </div>
      ) : (
        <Overview d={d} />
      )}
    </>
  );
}

function Overview({ d }: { d: HrDashboard }) {
  const t = useTranslations("hrDashboard");
  const lineName = useLineName();
  const format = useFormat();
  const pay = d.payroll;
  const latest = pay?.latest ?? null;
  const previous = pay?.previous ?? null;
  const money = (value: number) => format.money(value, pay?.currency);
  const vsPrevious = previous ? t("vsPrevious") : undefined;
  const people = d.headcount.active + d.headcount.onLeave;
  const a = d.attendance;
  const count = (status: BoardStatus) => a?.counts[status] ?? 0;

  const departments = d.headcount.byDepartment.map((dep) => ({ label: dep.name ?? t("noDepartment"), value: dep.count }));
  const departmentDonut = <Donut slices={fold(departments, t("other"))} total={format.number(people)} totalLabel={t("employees")} emptyText={t("noEmployees")} />;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(16rem,1fr))]">
        <KpiCard
          icon="users"
          slot={2}
          href="/admin/hr"
          label={t("employees")}
          value={format.number(d.headcount.active)}
          note={t("activeNote", { onLeave: d.headcount.onLeave })}
          trend={
            <span className="whitespace-nowrap text-xs">
              <span className="font-bold tabular-nums text-success">+{d.headcount.hiredThisMonth}</span> <span className="text-text-faint">{t("hiredThisMonth")}</span>
            </span>
          }
        />
        {latest ? (
          <>
            <KpiCard icon="money" slot={1} href={`/admin/hr/payroll/${latest.id}`} label={t("payrollCost")} value={money(latest.gross)} note={t("grossPay")} trend={<Trend value={latest.gross} previous={previous?.gross} label={vsPrevious} upIsGood="neutral" />} />
            <KpiCard icon="briefcase" slot={0} href={`/admin/hr/payroll/${latest.id}`} label={t("netPay")} value={money(latest.net)} note={t("payslipCount", { count: latest.employeeCount })} trend={<Trend value={latest.net} previous={previous?.net} label={vsPrevious} />} />
            <KpiCard icon="chart" slot={4} label={t("averagePay")} value={money(latest.averageGross)} note={t("perEmployee")} trend={<Trend value={latest.averageGross} previous={previous?.averageGross} label={vsPrevious} />} />
          </>
        ) : (
          <>
            <KpiCard icon="calendar" slot={1} href="/admin/hr/time-off" label={t("outToday")} value={format.number(d.timeOff.outToday)} note={t("onApprovedLeave")} />
            <KpiCard icon="bell" slot={0} href="/admin/hr/time-off" label={t("timeOffRequests")} value={format.number(d.timeOff.pending)} note={t("waitingDecision")} />
            {a ? (
              <KpiCard icon="clock" slot={4} href="/admin/hr/attendance" label={t("presentToday")} value={`${a.present} / ${a.expected}`} note={t("scheduledToday")} />
            ) : (
              <KpiCard icon="briefcase" slot={4} label={t("leftThisMonth")} value={format.number(d.headcount.leftThisMonth)} note={t("suspendedNote", { count: d.headcount.suspended })} />
            )}
          </>
        )}
      </div>

      <div className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,20rem),1fr))]">
        {latest ? (
          <DashCard title={t("payBreakdown")} href={`/admin/hr/payroll/${latest.id}`} link={t("viewRun")}>
            <Donut
              slices={latest.earnings.map((line) => ({ label: line.label ? lineName({ kind: "EARNING", category: line.label, label: null }) : t("other"), value: line.amount, display: money(line.amount) }))}
              total={format.compactMoney(latest.gross, pay!.currency)}
              totalLabel={t("grossPay")}
              emptyText={t("noEarnings")}
            />
            {pay!.otherCurrencies && <p className="mt-3 text-xs text-text-faint">{t("otherCurrencies", { currency: pay!.currency })}</p>}
          </DashCard>
        ) : (
          <DashCard title={t("byDepartment")} href="/admin/hr" link={t("allEmployees")}>
            {departmentDonut}
          </DashCard>
        )}

        <DashCard title={t("toCheck")}>
          <div className="flex flex-col divide-y">
            <CheckRow icon="calendar" href="/admin/hr/time-off" label={t("timeOffRequests")} sub={t("waitingDecision")} badge={<CountBadge count={d.timeOff.pending} />} />
            {a && <CheckRow icon="pencil" href="/admin/hr/attendance?view=corrections" label={t("corrections")} sub={t("waitingDecision")} badge={<CountBadge count={a.pendingCorrections} />} />}
            {a && <CheckRow icon="clock" href="/admin/hr/attendance" label={t("missingClockOuts")} sub={t("pastWeek")} badge={<CountBadge count={a.missingClockOuts} tone="error" />} />}
            {pay && (
              <CheckRow
                icon="money"
                href={pay.draft ? `/admin/hr/payroll/${pay.draft.id}` : "/admin/hr/payroll"}
                label={pay.draft ? t("draftRun", { start: format.date(pay.draft.periodStart), end: format.date(pay.draft.periodEnd) }) : t("payRuns")}
                sub={pay.draft ? t("payDate", { date: format.date(pay.draft.payDate) }) : t("noDraft")}
                badge={pay.draft ? <Badge tone="warning">{t("toFinalize")}</Badge> : <Badge tone="success">{t("upToDate")}</Badge>}
              />
            )}
            {d.headcount.suspended > 0 && <CheckRow icon="lock" href="/admin/hr" label={t("suspended")} sub={t("suspendedSub")} badge={<Badge tone="warning">{d.headcount.suspended}</Badge>} />}
          </div>
        </DashCard>

        {a ? (
          <DashCard title={t("attendanceToday")} href="/admin/hr/attendance" link={t("live")}>
            <Ring done={a.present} total={a.expected} label={t("clockedIn")}>
              <RingFigures
                items={[
                  { label: t("working"), value: count("WORKING") },
                  { label: t("onBreak"), value: count("MEAL") + count("BREAK") },
                  { label: t("lateOrAbsent"), value: count("LATE") + count("ABSENT") },
                ]}
              />
            </Ring>
          </DashCard>
        ) : pay?.draft ? (
          <DashCard title={t("payslipProgress")} href={`/admin/hr/payroll/${pay.draft.id}`} link={t("viewRun")}>
            <Ring done={pay.draft.ready} total={pay.draft.payslips} label={t("payslipsReady")}>
              <RingFigures
                items={[
                  { label: t("ready"), value: pay.draft.ready },
                  { label: t("toFill"), value: pay.draft.payslips - pay.draft.ready },
                ]}
              />
            </Ring>
          </DashCard>
        ) : null}
      </div>

      <div className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr))]">
        {pay ? (
          <DashCard title={t("recentRuns")} href="/admin/hr/payroll" link={t("allRuns")}>
            {pay.recent.length === 0 ? (
              <p className="py-6 text-center text-sm text-text-muted">{t("noRuns")}</p>
            ) : (
              <div className="-mx-5 overflow-x-auto">
                <table className="w-full min-w-[26rem] text-sm">
                  <thead>
                    <tr className="border-y bg-surface-2/50 text-left text-xs font-semibold text-text-muted">
                      <th className="px-5 py-2.5">{t("table.period")}</th>
                      <th className="px-3 py-2.5 text-right">{t("table.gross")}</th>
                      <th className="px-3 py-2.5 text-right">{t("table.net")}</th>
                      <th className="px-5 py-2.5">{t("table.status")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y tabular-nums">
                    {pay.recent.map((run) => (
                      <tr key={run.id} {...rowLink} className="group cursor-pointer hover:bg-surface-2/40">
                        <td className="whitespace-nowrap px-5 py-3">
                          <Link href={`/admin/hr/payroll/${run.id}`} data-row-link className="font-semibold group-hover:text-brand-text">
                            {format.date(run.periodStart)} – {format.date(run.periodEnd)}
                          </Link>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right">{money(run.totalGross)}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-right">{money(run.totalNet)}</td>
                        <td className="px-5 py-3">
                          <Badge tone={run.status === "FINALIZED" ? "success" : "warning"}>{t(`runStatus.${run.status}`)}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </DashCard>
        ) : (
          <UpcomingTimeOff d={d} />
        )}
        {latest ? (
          <DashCard title={t("deductionsTitle", { date: format.date(latest.payDate) })}>
            <Bars bars={latest.deductionLines.map((line) => ({ label: line.label ? lineName({ kind: "DEDUCTION", category: line.label, label: null }) : t("other"), value: line.amount }))} format={(v) => format.compactMoney(v, pay!.currency)} emptyText={t("noDeductions")} />
          </DashCard>
        ) : (
          <DashCard title={t("hiresTitle")}>
            <Bars
              bars={[
                { label: t("hired"), value: d.headcount.hiredThisMonth },
                { label: t("left"), value: d.headcount.leftThisMonth },
                { label: t("onLeave"), value: d.headcount.onLeave },
                { label: t("suspended"), value: d.headcount.suspended },
              ]}
              format={(v) => format.number(v)}
              emptyText={t("nothingThisMonth")}
              whole
            />
          </DashCard>
        )}
      </div>

      {pay && (
        <div className="grid gap-6 [grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr))]">
          <UpcomingTimeOff d={d} />
          <DashCard title={t("byDepartment")} href="/admin/hr" link={t("allEmployees")}>
            {departmentDonut}
          </DashCard>
        </div>
      )}
    </div>
  );
}

function UpcomingTimeOff({ d }: { d: HrDashboard }) {
  const t = useTranslations("hrDashboard");
  const format = useFormat();
  return (
    <DashCard title={t("upcomingTimeOff")} href="/admin/hr/time-off" link={t("allTimeOff")}>
      {d.timeOff.upcoming.length === 0 ? (
        <p className="py-6 text-center text-sm text-text-muted">{t("noUpcoming")}</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {d.timeOff.upcoming.map((leave) => (
            <li key={leave.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <span className="min-w-0">
                <Link href={`/admin/hr/employees/${leave.employee.id}`} className="font-semibold hover:text-brand-text">
                  {leave.employee.name}
                </Link>
                <span className="block text-xs text-text-muted">{leave.type}</span>
              </span>
              <span className="text-right text-xs tabular-nums text-text-muted">
                {format.date(leave.startDate)} – {format.date(leave.endDate)}
                <span className="block">{t("days", { count: leave.days })}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </DashCard>
  );
}

/** A count waiting for someone: warning (or error) when above zero, "None" in green otherwise. */
function CountBadge({ count, tone = "warning" }: { count: number; tone?: "warning" | "error" }) {
  const t = useTranslations("hrDashboard");
  return count > 0 ? <Badge tone={tone}>{count}</Badge> : <Badge tone="success">{t("none")}</Badge>;
}

/** Keeps the five largest and adds the rest up as one "Other" slice, so a donut never needs a seventh colour. */
function fold(slices: Array<{ label: string; value: number }>, other: string) {
  if (slices.length <= 6) return slices;
  return [...slices.slice(0, 5), { label: other, value: slices.slice(5).reduce((sum, s) => sum + s.value, 0) }];
}
