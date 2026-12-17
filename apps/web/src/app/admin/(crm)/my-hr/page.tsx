"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { EmployeeProfile, LeaveRequest, MyHr } from "@kouland/contracts";
import { Field, Icon, Input } from "@kouland/ui";
import { Balances, EMPLOYEE_STATUS_TONE, EmployeeAvatar, LeaveDates, LeaveStatusBadge, Section, useMoney } from "@/admin/hr/hr-ui";
import { DecisionDialog, LeaveFields } from "@/admin/hr/leave-ui";
import { TimeClock } from "@/admin/hr/time-clock";
import { YtdSection } from "@/admin/hr/payroll-ui";
import { MyTimesheet } from "@/admin/hr/my-timesheet";
import { MyAttendance, MyNews, MyReimbursements, MySalaryHistory } from "@/admin/hr/portal-ui";
import { useFormat, useLoad, useSubmit, useUrlState } from "@/admin/hooks";
import { MyPayments } from "@/admin/payments/my-payments";
import { Badge, DetailList, EmptyState, ErrorNotice, FormError, LoadingRows, Modal, PageHeader, rowLink } from "@/admin/ui";
import { api } from "@/lib/api";

const VIEWS = ["overview", "time", "pay", "details"] as const;

/**
 * Self-service: the person's own record, news, time, pay and reimbursements, and their team's requests if
 * they manage people.
 */
export default function MyHrPage() {
  const t = useTranslations("myHr");
  const th = useTranslations("hr");
  const tp = useTranslations("payroll");
  const tq = useTranslations("portal");
  const format = useFormat();
  const money = useMoney();
  const me = useLoad(() => api.hr.me(), []);
  const [url, setUrl] = useUrlState({ view: "overview" });
  const view = VIEWS.find((v) => v === url.view) ?? "overview";
  const [requesting, setRequesting] = useState(false);
  const [deciding, setDeciding] = useState<{ request: LeaveRequest; status: "APPROVED" | "REFUSED" } | null>(null);
  const cancel = useSubmit();

  if (me.error) return <ErrorNotice message={me.error.message} onRetry={me.reload} />;
  if (!me.data) return <LoadingRows rows={8} />;
  const d: MyHr = me.data;
  const today = new Date().toISOString().slice(0, 10);

  const team = d.teamRequests.length > 0 && (
    <Section title={t("teamRequests")}>
      <ul className="divide-y">
        {d.teamRequests.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold">{r.employee.name}</p>
              <p className="text-xs text-text-muted">
                {r.leaveType.name} · <LeaveDates request={r} />
                {r.reason ? ` · ${r.reason}` : ""}
              </p>
            </div>
            <span className="flex gap-2">
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setDeciding({ request: r, status: "REFUSED" })}>
                {th("refuse")}
              </button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setDeciding({ request: r, status: "APPROVED" })}>
                {th("approve")}
              </button>
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );

  const decision = deciding && (
    <DecisionDialog
      request={deciding.request}
      status={deciding.status}
      onClose={() => setDeciding(null)}
      onDone={() => {
        setDeciding(null);
        void me.reload();
      }}
    />
  );

  if (!d.employee) {
    return (
      <>
        <PageHeader title={t("title")} subtitle={t("subtitle")} />
        <div className="flex flex-col gap-6">
          {team}
          <div className="card">
            <EmptyState icon="idcard" title={t("notLinked")} body={t("notLinkedBody")} />
          </div>
        </div>
        {decision}
      </>
    );
  }
  const e = d.employee;

  return (
    <>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            <EmployeeAvatar employee={e} src={e.hasPhoto ? api.hr.myPhotoUrl() : null} />
            {t("title")}
          </span>
        }
        subtitle={[e.name, e.employeeNumber, e.jobTitle, e.department?.name].filter(Boolean).join(" · ")}
        actions={
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setRequesting(true)} disabled={d.leaveTypes.length === 0}>
            <Icon name="calendar" className="h-4 w-4" />
            {t("requestTimeOff")}
          </button>
        }
      />
      <div className="mb-5 flex flex-wrap gap-2">
        {VIEWS.map((v) => (
          <button key={v} type="button" aria-pressed={view === v} onClick={() => setUrl({ view: v })} className={`btn btn-sm ${view === v ? "btn-secondary" : "btn-outline"}`}>
            {tq(`views.${v}`)}
          </button>
        ))}
      </div>
      {view === "overview" ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex flex-col gap-6">
            <TimeClock part="clock" />
            {team}
            <Section title={t("timeOff", { year: new Date().getFullYear() })}>
              <Balances balances={d.balances} />
              <h3 className="mb-2 mt-6 text-sm font-semibold">{t("myRequests")}</h3>
              <FormError message={cancel.formError} />
              {d.requests.length === 0 ? (
                <p className="text-sm text-text-muted">{t("noRequests")}</p>
              ) : (
                <ul className="divide-y">
                  {d.requests.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                      <span className="min-w-0">
                        <span className="font-semibold">{r.leaveType.name}</span>
                        <span className="block text-xs text-text-muted">
                          <LeaveDates request={r} />
                        </span>
                        {r.decisionNote && <span className="block text-xs text-text-faint">{r.decisionNote}</span>}
                      </span>
                      <span className="flex items-center gap-2">
                        <LeaveStatusBadge status={r.status} />
                        {(r.status === "PENDING" || (r.status === "APPROVED" && r.startDate > today)) && (
                          <button
                            type="button"
                            className="text-xs font-semibold text-brand-text hover:underline"
                            disabled={cancel.pending}
                            onClick={() =>
                              void cancel
                                .submit(async () => {
                                  await api.hr.cancelLeave(r.id);
                                  return true;
                                })
                                .then((ok) => {
                                  if (ok) void me.reload();
                                })
                            }
                          >
                            {t("cancel")}
                          </button>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
          <aside className="flex flex-col gap-6">
            <MyNews />
            {d.team.length > 0 && (
              <Section title={t("myTeam")} actions={<TeamAttendanceLink />}>
                <ul className="divide-y">
                  {d.team.map((member) => (
                    <li key={member.id} className="flex flex-wrap items-center gap-3 py-2.5">
                      <EmployeeAvatar employee={member} src={member.hasPhoto ? api.hr.teamPhotoUrl(member.id) : null} size="sm" />
                      <div className="min-w-0 flex-1 text-sm">
                        <p className="font-semibold">{member.name}</p>
                        <p className="truncate text-xs text-text-muted">{[member.jobTitle, member.department?.name, th(`workArrangement.${member.workArrangement}`)].filter(Boolean).join(" · ")}</p>
                      </div>
                      <Badge tone={EMPLOYEE_STATUS_TONE[member.status]}>{th(`status.${member.status}`)}</Badge>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </aside>
        </div>
      ) : view === "time" ? (
        <div className="flex flex-col gap-6">
          <MyTimesheet />
          <MyAttendance />
          <TimeClock part="corrections" />
        </div>
      ) : view === "pay" ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="flex flex-col gap-6">
            <Section title={t("payslips")}>
              {d.payslips.length === 0 ? (
                <p className="text-sm text-text-muted">{t("noPayslips")}</p>
              ) : (
                <ul className="divide-y">
                  {d.payslips.map((p) => (
                    <li key={p.id} {...rowLink} className="group flex cursor-pointer items-center justify-between gap-2 py-2.5 text-sm">
                      <Link href={`/admin/hr/payslips/${p.id}`} data-row-link className="font-semibold group-hover:text-brand-text">
                        {format.date(p.payRun.periodStart)} – {format.date(p.payRun.periodEnd)}
                        {p.payRun.kind === "CORRECTION" && <span className="ml-2 text-xs font-normal text-text-muted">{tp("correction")}</span>}
                        <span className="block text-xs font-normal text-text-muted">{th("paidOn", { date: format.date(p.payRun.payDate) })}</span>
                      </Link>
                      <span className="flex items-center gap-4">
                        <span className="font-semibold tabular-nums">{money(p.net, p.currency)}</span>
                        <a href={api.hr.paystubUrl(p.id, p.currency === "USD" ? "letter" : "a4")} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm">
                          PDF
                        </a>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
            <MyReimbursements canAsk={e.status !== "TERMINATED"} />
            {d.payslips.length > 0 && <YtdSection employeeId={null} currency={d.payslips[0]!.currency} />}
          </div>
          <aside className="flex flex-col gap-6">
            <MySalaryHistory />
            <MyPayments />
          </aside>
        </div>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <MyDetails employee={e} onSaved={me.reload} />
          {me.data?.smsAlerts && <SmsAlerts value={me.data.smsAlerts} number={e.phone} onSaved={me.reload} />}
          <aside>
            <Section title={t("myJob")}>
              <DetailList
                items={[
                  { label: th("fields.employeeNumber"), value: e.employeeNumber },
                  { label: th("fields.jobTitle"), value: e.jobTitle },
                  { label: th("fields.manager"), value: e.manager?.name },
                  { label: th("fields.workArrangement"), value: th(`workArrangement.${e.workArrangement}`) },
                  { label: th("fields.schedule"), value: e.schedule?.name },
                  { label: th("fields.startDate"), value: format.date(e.startDate) },
                  { label: th("fields.employmentType"), value: th(`employmentType.${e.employmentType}`) },
                  ...(e.payType && e.payRate && e.payFrequency
                    ? [
                        { label: e.payType === "HOURLY" ? th("fields.hourlyRate") : th("fields.annualSalary"), value: money(e.payRate, e.currency) },
                        { label: th("fields.payFrequency"), value: th(`payFrequency.${e.payFrequency}`) },
                      ]
                    : []),
                ]}
              />
            </Section>
          </aside>
        </div>
      )}

      {requesting && (
        <RequestTimeOff
          types={d.leaveTypes}
          onClose={() => setRequesting(false)}
          onDone={() => {
            setRequesting(false);
            void me.reload();
          }}
        />
      )}
      {decision}
    </>
  );
}

/** To the team's attendance, with the number of corrections waiting for a decision. */
function TeamAttendanceLink() {
  const t = useTranslations("attendance");
  const waiting = useLoad(() => api.hr.corrections("pending"), []);
  const count = waiting.data?.filter((c) => c.canDecide).length ?? 0;
  return (
    <Link href={count > 0 ? "/admin/hr/attendance?view=corrections" : "/admin/hr/attendance"} className="btn btn-outline btn-sm">
      <Icon name="clock" className="h-4 w-4" />
      {count > 0 ? t("teamAttendanceWaiting", { count }) : t("teamAttendance")}
    </Link>
  );
}

function RequestTimeOff({ types, onClose, onDone }: { types: MyHr["leaveTypes"]; onClose: () => void; onDone: () => void }) {
  const t = useTranslations("myHr");
  const tc = useTranslations("common");
  const [values, setValues] = useState({ leaveTypeId: "", startDate: "", endDate: "", reason: "" });
  const form = useSubmit();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const done = await form.submit(() => api.hr.requestTimeOff(values));
    if (done) onDone();
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("requestTimeOff")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="request-leave-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("working") : t("send")}
          </button>
        </>
      }
    >
      <form id="request-leave-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <LeaveFields values={values} onChange={(next) => setValues({ ...values, ...next })} types={types} errorFor={form.errorFor} />
        <p className="text-xs text-text-muted">{t("requestHint")}</p>
      </form>
    </Modal>
  );
}

/** The employee's own choice to get HR notifications by text message. */
function SmsAlerts({ value, number, onSaved }: { value: NonNullable<MyHr["smsAlerts"]>; number: string | null; onSaved: () => void }) {
  const t = useTranslations("hrAlerts");
  const form = useSubmit();
  async function turn(on: boolean) {
    const done = await form.submit(async () => {
      await api.hr.setSmsAlerts(on);
      return true;
    });
    if (done) onSaved();
  }
  return (
    <Section title={t("texts")} actions={<Badge tone={value.on ? "success" : "neutral"}>{value.on ? t("on") : t("off")}</Badge>}>
      <div className="flex flex-col items-start gap-3 text-sm">
        <FormError message={form.formError} />
        <p className="text-text-muted">{value.phone ? t("textsBody", { phone: number ?? "" }) : t("textsNoPhone")}</p>
        {(value.on || value.phone) && (
          <button type="button" className={`btn btn-sm ${value.on ? "btn-outline" : "btn-primary"}`} disabled={form.pending} onClick={() => void turn(!value.on)}>
            {value.on ? t("turnOff") : t("turnOn")}
          </button>
        )}
      </div>
    </Section>
  );
}

/** The details the employee keeps up to date themselves. */
function MyDetails({ employee, onSaved }: { employee: EmployeeProfile; onSaved: () => void }) {
  const t = useTranslations("myHr");
  const th = useTranslations("hr");
  const tc = useTranslations("common");
  const [values, setValues] = useState({
    personalEmail: employee.personalEmail ?? "",
    phone: employee.phone ?? "",
    addressLine: employee.addressLine ?? "",
    city: employee.city ?? "",
    state: employee.state ?? "",
    postalCode: employee.postalCode ?? "",
    country: employee.country ?? "",
    emergencyName: employee.emergencyName ?? "",
    emergencyPhone: employee.emergencyPhone ?? "",
    emergencyRelation: employee.emergencyRelation ?? "",
  });
  const [saved, setSaved] = useState(false);
  const form = useSubmit();
  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const done = await form.submit(() => api.hr.updateMe(values));
    if (done) {
      setSaved(true);
      onSaved();
    }
  }
  const field = (key: keyof typeof values, label: string, type = "text") => (
    <Field htmlFor={`me-${key}`} label={label} optionalLabel={tc("optional")} error={form.errorFor(key)}>
      <Input id={`me-${key}`} type={type} value={values[key]} onChange={(e) => setValues({ ...values, [key]: e.target.value })} invalid={!!form.errorFor(key)} />
    </Field>
  );
  return (
    <Section title={t("myDetails")}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <p className="text-sm text-text-muted">{t("myDetailsHint")}</p>
        <FormError message={form.formError} />
        <div className="grid gap-4 sm:grid-cols-2">
          {field("phone", th("fields.phone"), "tel")}
          {field("personalEmail", th("fields.personalEmail"), "email")}
          {field("addressLine", th("fields.addressLine"))}
          {field("city", th("fields.city"))}
          {field("state", th("fields.state"))}
          {field("postalCode", th("fields.postalCode"))}
          {field("country", th("fields.country"))}
        </div>
        <h3 className="text-sm font-semibold">{th("form.emergency")}</h3>
        <div className="grid gap-4 sm:grid-cols-3">
          {field("emergencyName", th("fields.emergencyName"))}
          {field("emergencyPhone", th("fields.emergencyPhone"), "tel")}
          {field("emergencyRelation", th("fields.emergencyRelation"))}
        </div>
        <div className="flex items-center justify-end gap-3">
          {saved && <span className="text-sm text-success">{tc("saved")}</span>}
          <button type="submit" className="btn btn-primary btn-sm" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </div>
      </form>
    </Section>
  );
}
