"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { Payslip, PayRunDetail } from "@kouland/contracts";
import { Field, Icon, Input } from "@kouland/ui";
import { useMoney } from "@/admin/hr/hr-ui";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { Badge, ConfirmDialog, ErrorNotice, FormError, LoadingRows, Modal, PageHeader } from "@/admin/ui";
import { api } from "@/lib/api";

/** Common US payroll lines, offered while typing. Amounts are always entered by HR. */
const SUGGESTED = {
  EARNING: ["Regular pay", "Overtime", "Bonus", "Commission", "Holiday pay", "Reimbursement"],
  DEDUCTION: ["Federal income tax", "State income tax", "Social Security", "Medicare", "401(k)", "Health insurance", "Dental insurance", "Garnishment"],
};

export default function PayRunPage() {
  const t = useTranslations("hr");
  const format = useFormat();
  const money = useMoney();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { can } = useCan();
  const run = useLoad(() => api.hr.payRun(id), [id]);
  const finalize = useSubmit();
  const removal = useSubmit();
  const [editing, setEditing] = useState<Payslip | null>(null);
  const [confirm, setConfirm] = useState<"finalize" | "delete" | null>(null);

  const back = { href: "/admin/hr/payroll", label: t("tabs.payroll") };
  if (!can("PAYROLL", "VIEW")) return <ErrorNotice message={t("noAccess")} />;
  if (run.error) return <ErrorNotice message={run.error.message} onRetry={run.reload} />;
  if (!run.data) return <LoadingRows rows={8} />;
  const r: PayRunDetail = run.data;
  const draft = r.status === "DRAFT";
  const canEdit = can("PAYROLL", "EDIT") && draft;

  return (
    <>
      <PageHeader
        back={back}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {format.date(r.periodStart)} – {format.date(r.periodEnd)}
            <Badge tone={draft ? "warning" : "success"}>{t(`payRunStatus.${r.status}`)}</Badge>
          </span>
        }
        subtitle={`${t(`payFrequency.${r.payFrequency}`)} · ${t("paidOn", { date: format.date(r.payDate) })}${r.notes ? ` · ${r.notes}` : ""}`}
        actions={
          <span className="flex flex-wrap gap-2">
            <a href={api.hr.payRunExportUrl(id)} className="btn btn-outline btn-sm">
              <Icon name="document" className="h-4 w-4" />
              {t("exportCsv")}
            </a>
            {draft && can("PAYROLL", "MANAGE") && (
              <button type="button" className="btn btn-danger-outline btn-sm" onClick={() => setConfirm("delete")}>
                <Icon name="trash" className="h-4 w-4" />
                {t("delete")}
              </button>
            )}
            {/* Approving and finalizing is separate from preparing: Payroll "manage". */}
            {draft && can("PAYROLL", "MANAGE") && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setConfirm("finalize")}>
                <Icon name="check" className="h-4 w-4" />
                {t("finalize")}
              </button>
            )}
          </span>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          { label: t("employees"), value: String(r.employeeCount) },
          { label: t("totalGross"), value: money(r.totalGross) },
          { label: t("totalDeductions"), value: money(r.totalDeductions) },
          { label: t("totalNet"), value: money(r.totalNet) },
        ].map((stat) => (
          <div key={stat.label} className="card p-4">
            <p className="text-xs font-medium text-text-muted">{stat.label}</p>
            <p className="font-display text-2xl font-extrabold tabular-nums">{stat.value}</p>
          </div>
        ))}
      </div>
      {draft && <p className="mb-4 rounded-lg bg-warning/10 px-4 py-3 text-sm">{t("draftNotice")}</p>}
      {draft && r.payslips.some((p) => p.timesheet && p.timesheet.approved < p.timesheet.expected) && (
        <p className="mb-4 rounded-lg bg-warning/10 px-4 py-3 text-sm">
          {t("timesheetsMissing", { names: r.payslips.filter((p) => p.timesheet && p.timesheet.approved < p.timesheet.expected).map((p) => p.employee.name).join(", ") })}{" "}
          <Link href="/admin/hr/attendance?view=timesheets" className="font-semibold text-brand-text hover:underline">
            {t("openTimesheets")}
          </Link>
        </p>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[44rem] text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-text-faint">
              <th className="px-5 py-3 font-semibold">{t("employee")}</th>
              <th className="px-3 py-3 font-semibold">{t("fields.payType")}</th>
              <th className="px-3 py-3 text-right font-semibold">{t("hours")}</th>
              <th className="px-3 py-3 text-right font-semibold">{t("gross")}</th>
              <th className="px-3 py-3 text-right font-semibold">{t("deductionsLabel")}</th>
              <th className="px-3 py-3 text-right font-semibold">{t("net")}</th>
              <th className="px-5 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {r.payslips.map((p) => (
              <tr key={p.id} className="hover:bg-surface-2/40">
                <td className="px-5 py-3">
                  <span className="font-semibold">{p.employee.name}</span>
                  <span className="block text-xs text-text-muted">{p.jobTitle}</span>
                </td>
                <td className="px-3 py-3 text-text-muted">
                  {t(`payType.${p.payType}`)}
                  <span className="block text-xs">{p.payType === "HOURLY" ? t("perHour", { amount: money(p.payRate) }) : t("perYear", { amount: money(p.payRate) })}</span>
                </td>
                <td className="px-3 py-3 text-right tabular-nums">
                  {p.hours ?? "—"}
                  {p.timesheet && p.timesheet.overtimeHours + p.timesheet.doubleHours > 0 && (
                    <span className="block text-xs text-text-muted">{t("overtimeHours", { hours: p.timesheet.overtimeHours + p.timesheet.doubleHours })}</span>
                  )}
                  {p.timesheet && p.timesheet.approved < p.timesheet.expected && (
                    <span className="block text-xs font-semibold text-warning">{t("timesheetMissing")}</span>
                  )}
                </td>
                <td className="px-3 py-3 text-right tabular-nums">{money(p.gross)}</td>
                <td className="px-3 py-3 text-right tabular-nums text-text-muted">{money(p.deductions)}</td>
                <td className="px-3 py-3 text-right font-semibold tabular-nums">{money(p.net)}</td>
                <td className="px-5 py-3 text-right">
                  <span className="inline-flex gap-1">
                    {canEdit && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(p)}>
                        {t("edit")}
                      </button>
                    )}
                    <Link href={`/admin/hr/payslips/${p.id}`} className="btn btn-ghost btn-sm">
                      {t("view")}
                    </Link>
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <PayslipEditor
          payslip={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void run.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={confirm === "finalize"}
        title={t("finalizeTitle")}
        body={t("finalizeBody", { count: r.employeeCount })}
        confirmLabel={t("finalize")}
        pending={finalize.pending}
        error={finalize.formError}
        onConfirm={() =>
          void finalize
            .submit(() => api.hr.finalizePayRun(id))
            .then((next) => {
              if (!next) return;
              run.setData(next);
              setConfirm(null);
            })
        }
        onClose={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        title={t("deletePayRunTitle")}
        body={t("deletePayRunBody")}
        confirmLabel={t("delete")}
        pending={removal.pending}
        error={removal.formError}
        onConfirm={() =>
          void removal
            .submit(async () => {
              await api.hr.removePayRun(id);
              return true;
            })
            .then((ok) => {
              if (ok) router.push("/admin/hr/payroll");
            })
        }
        onClose={() => setConfirm(null)}
      />
    </>
  );
}

type Line = { kind: "EARNING" | "DEDUCTION"; label: string; amount: string };

/** Hours (hourly employees), earnings and deductions of one payslip, with live totals. */
function PayslipEditor({ payslip, onClose, onSaved }: { payslip: Payslip; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const money = useMoney();
  const hourly = payslip.payType === "HOURLY";
  const [hours, setHours] = useState(payslip.hours === null ? "" : String(payslip.hours));
  const [lines, setLines] = useState<Line[]>(payslip.lines.map((l) => ({ ...l, amount: String(l.amount) })));
  const form = useSubmit();

  const num = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const shown = lines.map((l, i) => (hourly && i === 0 && l.kind === "EARNING" && l.label === "Regular pay" ? { ...l, amount: String(Math.round(num(hours) * payslip.payRate * 100) / 100) } : l));
  const gross = shown.filter((l) => l.kind === "EARNING").reduce((s, l) => s + num(l.amount), 0);
  const deductions = shown.filter((l) => l.kind === "DEDUCTION").reduce((s, l) => s + num(l.amount), 0);

  const update = (index: number, next: Partial<Line>) => setLines((all) => all.map((l, i) => (i === index ? { ...l, ...next } : l)));
  const add = (kind: Line["kind"]) => setLines((all) => [...all, { kind, label: "", amount: "" }]);
  const remove = (index: number) => setLines((all) => all.filter((_, i) => i !== index));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const done = await form.submit(() => api.hr.updatePayslip(payslip.id, { hours: hourly && hours !== "" ? Number(hours) : null, lines: shown.map((l) => ({ ...l, amount: l.amount || "0" })) }));
    if (done) onSaved();
  }

  const block = (kind: Line["kind"]) => (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold">{kind === "EARNING" ? t("earnings") : t("deductionsLabel")}</h3>
        <button type="button" className="text-xs font-semibold text-brand-text hover:underline" onClick={() => add(kind)}>
          {kind === "EARNING" ? t("addEarning") : t("addDeduction")}
        </button>
      </div>
      <datalist id={`suggest-${kind}`}>
        {SUGGESTED[kind].map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <ul className="flex flex-col gap-2">
        {shown.map((l, i) =>
          l.kind !== kind ? null : (
            <li key={i} className="flex items-center gap-2">
              <label htmlFor={`line-label-${i}`} className="sr-only">
                {t("lineLabel")}
              </label>
              <Input id={`line-label-${i}`} list={`suggest-${kind}`} value={l.label} maxLength={80} placeholder={SUGGESTED[kind][0]} onChange={(e) => update(i, { label: e.target.value })} />
              <label htmlFor={`line-amount-${i}`} className="sr-only">
                {t("amount")}
              </label>
              <Input
                id={`line-amount-${i}`}
                type="number"
                min={0}
                step={0.01}
                className="!w-32 text-right"
                value={l.amount}
                disabled={hourly && i === 0 && l.label === "Regular pay"}
                onChange={(e) => update(i, { amount: e.target.value })}
              />
              <button type="button" className="btn btn-ghost btn-sm !px-2" aria-label={t("removeLine")} onClick={() => remove(i)}>
                <Icon name="close" className="h-4 w-4" />
              </button>
            </li>
          ),
        )}
      </ul>
    </div>
  );

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={t("editPayslip", { name: payslip.employee.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="payslip-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      <form id="payslip-form" onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <FormError message={form.formError ?? form.errorFor("lines") ?? null} />
        {hourly && (
          <Field htmlFor="payslip-hours" label={t("hoursWorked")} hint={t("hoursHint", { rate: money(payslip.payRate) })} error={form.errorFor("hours")}>
            <Input id="payslip-hours" type="number" min={0} step={0.25} className="!w-40" value={hours} onChange={(e) => setHours(e.target.value)} />
          </Field>
        )}
        {block("EARNING")}
        {block("DEDUCTION")}
        <dl className="grid grid-cols-3 gap-3 rounded-xl bg-surface-2 p-4 text-sm">
          <div>
            <dt className="text-xs text-text-muted">{t("gross")}</dt>
            <dd className="font-semibold tabular-nums">{money(gross)}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">{t("deductionsLabel")}</dt>
            <dd className="font-semibold tabular-nums">{money(deductions)}</dd>
          </div>
          <div>
            <dt className="text-xs text-text-muted">{t("net")}</dt>
            <dd className={`font-semibold tabular-nums ${gross - deductions < 0 ? "text-error" : ""}`}>{money(gross - deductions)}</dd>
          </div>
        </dl>
        <p className="text-xs text-text-muted">{t("noTaxCalc")}</p>
      </form>
    </Modal>
  );
}
