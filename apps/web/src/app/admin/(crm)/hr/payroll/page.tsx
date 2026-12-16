"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { PAY_FREQUENCIES, type PayFrequency } from "@kouland/contracts";
import { Field, Icon, Textarea } from "@kouland/ui";
import { DateInput } from "@/components/date-input";
import { HrTabs, useMoney } from "@/admin/hr/hr-ui";
import { PayRunStatusBadge } from "@/admin/hr/payroll-ui";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { EmptyState, ErrorNotice, FormError, LoadingRows, Modal, PageHeader, Select, rowLink } from "@/admin/ui";
import { api } from "@/lib/api";

/** HR: pay runs, newest first. */
export default function PayrollPage() {
  const t = useTranslations("hr");
  const format = useFormat();
  const money = useMoney();
  const { can } = useCan();
  const runs = useLoad(() => api.hr.payRuns(), []);
  const waiting = useLoad(() => api.hr.reimbursements("pending"), []);
  const [creating, setCreating] = useState(false);

  if (!can("PAYROLL", "VIEW")) return <ErrorNotice message={t("noAccess")} />;
  const tp = useTranslations("payroll");
  const tq = useTranslations("portal");
  const settings = (
    <Link href="/admin/hr/payroll/settings" className="btn btn-outline btn-sm">
      <Icon name="cog" className="h-4 w-4" />
      {tp("settingsTitle")}
    </Link>
  );
  const add = can("PAYROLL", "EDIT") && (
    <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
      <Icon name="plus" className="h-4 w-4" />
      {t("newPayRun")}
    </button>
  );

  return (
    <>
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <span className="flex flex-wrap gap-2">
            <Link href="/admin/hr/payroll/reimbursements" className="btn btn-outline btn-sm">
              {tq("reimbursements")}
              {!!waiting.data?.length && <span className="ml-1 rounded-full bg-brand px-1.5 text-[0.65rem] font-bold text-on-brand">{waiting.data.length}</span>}
            </Link>
            {settings}
            {add}
          </span>
        }
      />
      <HrTabs active="payroll" />
      <p className="mb-4 rounded-lg bg-info/10 px-4 py-3 text-sm">{t("payrollNotice")}</p>
      <div className="card overflow-hidden">
        {runs.error ? (
          <div className="p-4">
            <ErrorNotice message={runs.error.message} onRetry={runs.reload} />
          </div>
        ) : !runs.data ? (
          <LoadingRows rows={4} />
        ) : runs.data.length === 0 ? (
          <EmptyState icon="money" title={t("noPayRuns")} body={t("noPayRunsBody")} action={add || undefined} />
        ) : (
          <ul className="divide-y">
            {runs.data.map((run) => (
              <li key={run.id} {...rowLink} className="group flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 hover:bg-surface-2/40">
                <div className="min-w-0 flex-1">
                  <Link href={`/admin/hr/payroll/${run.id}`} data-row-link className="font-semibold group-hover:text-brand-text">
                    {format.date(run.periodStart)} – {format.date(run.periodEnd)}
                  </Link>
                  <p className="mt-0.5 text-xs text-text-muted">
                    {run.kind === "CORRECTION" ? tp("correctionShort") : t(`payFrequency.${run.payFrequency}`)} · {t("paidOn", { date: format.date(run.payDate) })} · {t("employeesCount", { count: run.employeeCount })}
                  </p>
                </div>
                <span className="text-right text-sm">
                  <span className="block font-semibold tabular-nums">{money(run.totalNet)}</span>
                  <span className="block text-xs text-text-muted tabular-nums">{t("grossValue", { amount: money(run.totalGross) })}</span>
                </span>
                <PayRunStatusBadge run={run} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {creating && <NewPayRun onClose={() => setCreating(false)} />}
    </>
  );
}

function NewPayRun({ onClose }: { onClose: () => void }) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const router = useRouter();
  const [values, setValues] = useState({ periodStart: "", periodEnd: "", payDate: "", payFrequency: "BIWEEKLY" as PayFrequency, notes: "" });
  const form = useSubmit();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const run = await form.submit(() => api.hr.createPayRun(values));
    if (run) router.push(`/admin/hr/payroll/${run.id}`);
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("newPayRun")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="pay-run-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("working") : t("createPayRun")}
          </button>
        </>
      }
    >
      <form id="pay-run-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <Field htmlFor="run-frequency" label={t("fields.payFrequency")} hint={t("payRunFrequencyHint")} error={form.errorFor("payFrequency")}>
          <Select id="run-frequency" value={values.payFrequency} onChange={(v) => setValues({ ...values, payFrequency: v as PayFrequency })}>
            {PAY_FREQUENCIES.map((f) => (
              <option key={f} value={f}>
                {t(`payFrequency.${f}`)}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field htmlFor="run-start" label={t("periodStart")} error={form.errorFor("periodStart")}>
            <DateInput id="run-start" value={values.periodStart} onChange={(v) => setValues({ ...values, periodStart: v })} invalid={!!form.errorFor("periodStart")} />
          </Field>
          <Field htmlFor="run-end" label={t("periodEnd")} error={form.errorFor("periodEnd")}>
            <DateInput id="run-end" value={values.periodEnd} onChange={(v) => setValues({ ...values, periodEnd: v })} invalid={!!form.errorFor("periodEnd")} />
          </Field>
        </div>
        <Field htmlFor="run-pay-date" label={t("payDate")} error={form.errorFor("payDate")}>
          <DateInput id="run-pay-date" value={values.payDate} onChange={(v) => setValues({ ...values, payDate: v })} invalid={!!form.errorFor("payDate")} />
        </Field>
        <Field htmlFor="run-notes" label={t("fields.notes")} optionalLabel={tc("optional")}>
          <Textarea id="run-notes" rows={2} value={values.notes} onChange={(e) => setValues({ ...values, notes: e.target.value })} />
        </Field>
      </form>
    </Modal>
  );
}
