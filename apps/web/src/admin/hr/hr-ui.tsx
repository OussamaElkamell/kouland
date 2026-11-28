"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  EMPLOYEE_STATUSES,
  EMPLOYMENT_TYPES_HR,
  PAY_FREQUENCIES,
  PAY_TYPES,
  type EmployeeDetail,
  type EmployeeInput,
  type LeaveBalance,
  type LeaveRequest,
} from "@kouland/contracts";
import { Field, Input, Textarea } from "@kouland/ui";
import { DateInput } from "@/components/date-input";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { Badge, FormError, Select, type Tone } from "@/admin/ui";
import { api } from "@/lib/api";

export const EMPLOYEE_STATUS_TONE: Record<(typeof EMPLOYEE_STATUSES)[number], Tone> = { ACTIVE: "success", ON_LEAVE: "warning", TERMINATED: "neutral" };
export const LEAVE_STATUS_TONE: Record<LeaveRequest["status"], Tone> = { PENDING: "warning", APPROVED: "success", REFUSED: "error", CANCELLED: "neutral" };

/** Money with cents, as on a payslip. */
export function useMoney() {
  const locale = useLocale();
  return (value: number, currency = "USD") => new Intl.NumberFormat(locale === "en" ? "en-US" : locale, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

export function LeaveStatusBadge({ status }: { status: LeaveRequest["status"] }) {
  const t = useTranslations("hr");
  return <Badge tone={LEAVE_STATUS_TONE[status]}>{t(`leaveStatus.${status}`)}</Badge>;
}

/** "21 Dec – 25 Dec 2026 · 5 days" */
export function LeaveDates({ request }: { request: Pick<LeaveRequest, "startDate" | "endDate" | "days"> }) {
  const t = useTranslations("hr");
  const format = useFormat();
  const range = request.startDate === request.endDate ? format.date(request.startDate) : `${format.date(request.startDate)} – ${format.date(request.endDate)}`;
  return (
    <>
      {range} · {t("days", { count: request.days })}
    </>
  );
}

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

type Values = Record<keyof Omit<EmployeeInput, "payRate">, string> & { payRate: string };

function initial(employee?: EmployeeDetail): Values {
  return {
    firstName: employee?.firstName ?? "",
    lastName: employee?.lastName ?? "",
    workEmail: employee?.workEmail ?? "",
    personalEmail: employee?.personalEmail ?? "",
    phone: employee?.phone ?? "",
    jobTitle: employee?.jobTitle ?? "",
    departmentId: employee?.department?.id ?? "",
    managerId: employee?.manager?.id ?? "",
    userId: employee?.user?.id ?? "",
    employmentType: employee?.employmentType ?? "FULL_TIME",
    status: employee?.status ?? "ACTIVE",
    startDate: employee?.startDate ?? "",
    endDate: employee?.endDate ?? "",
    dateOfBirth: employee?.dateOfBirth ?? "",
    payType: employee?.payType ?? "SALARY",
    payRate: employee ? String(employee.payRate) : "",
    payFrequency: employee?.payFrequency ?? "BIWEEKLY",
    addressLine: employee?.addressLine ?? "",
    city: employee?.city ?? "",
    state: employee?.state ?? "",
    postalCode: employee?.postalCode ?? "",
    country: employee?.country ?? "United States",
    emergencyName: employee?.emergencyName ?? "",
    emergencyPhone: employee?.emergencyPhone ?? "",
    emergencyRelation: employee?.emergencyRelation ?? "",
    notes: employee?.notes ?? "",
  };
}

/** HR creates or edits an employee record. */
export function EmployeeForm({ employee }: { employee?: EmployeeDetail }) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const router = useRouter();
  const options = useLoad(() => api.hr.employeeOptions(employee?.id), [employee?.id]);
  const form = useSubmit();
  const [values, setValues] = useState<Values>(() => initial(employee));
  const set = (key: keyof Values) => (value: string) => setValues((v) => ({ ...v, [key]: value }));
  const input = (key: keyof Values) => (e: { target: { value: string } }) => set(key)(e.target.value);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = { ...values, departmentId: values.departmentId || null, managerId: values.managerId || null, userId: values.userId || null } as unknown as EmployeeInput;
    const saved = await form.submit(() => (employee ? api.hr.updateEmployee(employee.id, body) : api.hr.createEmployee(body)));
    if (saved) router.push(`/admin/hr/employees/${saved.id}`);
  }

  const err = form.errorFor;
  const text = (key: keyof Values, label: string, props: { type?: string; placeholder?: string; optional?: boolean; hint?: string } = {}) => (
    <Field htmlFor={`e-${key}`} label={label} optionalLabel={props.optional ? tc("optional") : undefined} hint={props.hint} error={err(key)}>
      <Input id={`e-${key}`} type={props.type ?? "text"} placeholder={props.placeholder} value={values[key]} onChange={input(key)} invalid={!!err(key)} />
    </Field>
  );
  const date = (key: keyof Values, label: string, optional = false) => (
    <Field htmlFor={`e-${key}`} label={label} optionalLabel={optional ? tc("optional") : undefined} error={err(key)}>
      <DateInput id={`e-${key}`} value={values[key]} onChange={set(key)} invalid={!!err(key)} />
    </Field>
  );
  const select = (key: keyof Values, label: string, items: Array<{ value: string; label: string }>, empty?: string) => (
    <Field htmlFor={`e-${key}`} label={label} error={err(key)}>
      <Select id={`e-${key}`} value={values[key]} onChange={set(key)} invalid={!!err(key)}>
        {empty !== undefined && <option value="">{empty}</option>}
        {items.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </Select>
    </Field>
  );
  const o = options.data;

  return (
    <form onSubmit={submit} className="flex flex-col gap-6" noValidate>
      <FormError message={form.formError} />
      <Section title={t("form.identity")}>
        <div className="grid gap-4 sm:grid-cols-2">
          {text("firstName", t("fields.firstName"))}
          {text("lastName", t("fields.lastName"))}
          {text("workEmail", t("fields.workEmail"), { type: "email", optional: true })}
          {text("personalEmail", t("fields.personalEmail"), { type: "email", optional: true })}
          {text("phone", t("fields.phone"), { type: "tel", placeholder: "+19185550123", optional: true })}
          {date("dateOfBirth", t("fields.dateOfBirth"), true)}
        </div>
      </Section>
      <Section title={t("form.job")}>
        <div className="grid gap-4 sm:grid-cols-2">
          {text("jobTitle", t("fields.jobTitle"))}
          {select("departmentId", t("fields.department"), (o?.departments ?? []).map((d) => ({ value: d.id, label: d.name })), t("none"))}
          {select("managerId", t("fields.manager"), (o?.employees ?? []).map((e) => ({ value: e.id, label: e.name })), t("none"))}
          {select("employmentType", t("fields.employmentType"), EMPLOYMENT_TYPES_HR.map((v) => ({ value: v, label: t(`employmentType.${v}`) })))}
          {select("status", t("fields.status"), EMPLOYEE_STATUSES.map((v) => ({ value: v, label: t(`status.${v}`) })))}
          {select("userId", t("fields.account"), (o?.accounts ?? []).map((a) => ({ value: a.id, label: `${a.name} · ${a.email}` })), t("noAccount"))}
          {date("startDate", t("fields.startDate"))}
          {date("endDate", t("fields.endDate"), true)}
        </div>
        <p className="field-hint mt-3">{t("form.accountHint")}</p>
      </Section>
      <Section title={t("form.pay")}>
        <div className="grid gap-4 sm:grid-cols-3">
          {select("payType", t("fields.payType"), PAY_TYPES.map((v) => ({ value: v, label: t(`payType.${v}`) })))}
          {text("payRate", values.payType === "HOURLY" ? t("fields.hourlyRate") : t("fields.annualSalary"), { type: "number", placeholder: values.payType === "HOURLY" ? "25.00" : "65000" })}
          {select("payFrequency", t("fields.payFrequency"), PAY_FREQUENCIES.map((v) => ({ value: v, label: t(`payFrequency.${v}`) })))}
        </div>
        <p className="field-hint mt-3">{t("form.payHint")}</p>
      </Section>
      <Section title={t("form.address")}>
        <div className="grid gap-4 sm:grid-cols-2">
          {text("addressLine", t("fields.addressLine"), { optional: true })}
          {text("city", t("fields.city"), { optional: true })}
          {text("state", t("fields.state"), { optional: true, placeholder: "OK" })}
          {text("postalCode", t("fields.postalCode"), { optional: true })}
          {text("country", t("fields.country"), { optional: true })}
        </div>
      </Section>
      <Section title={t("form.emergency")}>
        <div className="grid gap-4 sm:grid-cols-3">
          {text("emergencyName", t("fields.emergencyName"), { optional: true })}
          {text("emergencyPhone", t("fields.emergencyPhone"), { type: "tel", optional: true })}
          {text("emergencyRelation", t("fields.emergencyRelation"), { optional: true })}
        </div>
      </Section>
      <Section title={t("form.notes")}>
        <Field htmlFor="e-notes" label={t("fields.notes")} optionalLabel={tc("optional")} hint={t("form.notesHint")} error={err("notes")}>
          <Textarea id="e-notes" rows={4} value={values.notes} onChange={input("notes")} />
        </Field>
      </Section>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={() => router.back()}>
          {tc("cancel")}
        </button>
        <button type="submit" className="btn btn-primary" disabled={form.pending}>
          {form.pending ? tc("saving") : tc("save")}
        </button>
      </div>
    </form>
  );
}

/** Employees · Time off · Payroll, at the top of every HR page. */
export function HrTabs({ active }: { active: "employees" | "time-off" | "payroll" }) {
  const t = useTranslations("hr");
  const tabs = [
    { id: "employees", href: "/admin/hr" },
    { id: "time-off", href: "/admin/hr/time-off" },
    { id: "payroll", href: "/admin/hr/payroll" },
  ] as const;
  return (
    <nav className="mb-6 flex gap-1 border-b" aria-label={t("title")}>
      {tabs.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={active === tab.id ? "page" : undefined}
          className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${active === tab.id ? "border-brand text-text" : "border-transparent text-text-muted hover:text-text"}`}
        >
          {t(`tabs.${tab.id}`)}
        </Link>
      ))}
    </nav>
  );
}

/** Days allowed, used, pending and left this year, per type of time off. */
export function Balances({ balances, onEdit }: { balances: LeaveBalance[]; onEdit?: (balance: LeaveBalance) => void }) {
  const t = useTranslations("hr");
  if (balances.length === 0) return <p className="text-sm text-text-muted">{t("noLeaveTypes")}</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {balances.map((b) => (
        <div key={b.leaveType.id} className="rounded-xl border p-4">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-semibold">{b.leaveType.name}</p>
            {onEdit && (
              <button type="button" className="text-xs font-semibold text-brand-text hover:underline" onClick={() => onEdit(b)}>
                {t("changeAllowance")}
              </button>
            )}
          </div>
          {b.allowed === null ? (
            <p className="mt-1 text-sm text-text-muted">{t("noLimit", { used: b.used })}</p>
          ) : (
            <>
              <p className="mt-1 font-display text-2xl font-extrabold tabular-nums">
                {b.remaining}
                <span className="ml-1 text-sm font-medium text-text-muted">/ {b.allowed}</span>
              </p>
              <p className="text-xs text-text-muted">{t("balanceLine", { used: b.used, pending: b.pending })}</p>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
                <div className="h-full rounded-full bg-brand" style={{ width: `${Math.min(100, ((b.used + b.pending) / Math.max(1, b.allowed)) * 100)}%` }} />
              </div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
