"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { Payslip, PayRunDetail } from "@kouland/contracts";
import { Icon } from "@kouland/ui";
import { useMoney } from "@/admin/hr/hr-ui";
import { CorrectionDialog, PayRunStatusBadge, PayslipEditor, ReturnDialog } from "@/admin/hr/payroll-ui";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { ConfirmDialog, ErrorNotice, LoadingRows, PageHeader } from "@/admin/ui";
import { api } from "@/lib/api";

export default function PayRunPage() {
  const t = useTranslations("hr");
  const tp = useTranslations("payroll");
  const format = useFormat();
  const money = useMoney();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { can } = useCan();
  const run = useLoad(() => api.hr.payRun(id), [id]);
  const action = useSubmit();
  const removal = useSubmit();
  const [editing, setEditing] = useState<Payslip | null>(null);
  const [confirm, setConfirm] = useState<"recalculate" | "approve" | "finalize" | "delete" | null>(null);
  const [dialog, setDialog] = useState<"return" | "correct" | null>(null);

  const back = { href: "/admin/hr/payroll", label: t("tabs.payroll") };
  if (!can("PAYROLL", "VIEW")) return <ErrorNotice message={t("noAccess")} />;
  if (run.error) return <ErrorNotice message={run.error.message} onRetry={run.reload} />;
  if (!run.data) return <LoadingRows rows={8} />;
  const r: PayRunDetail = run.data;
  const draft = r.status === "DRAFT";
  const correction = r.kind === "CORRECTION";
  const canEdit = r.canEdit;
  const confirmTexts = {
    recalculate: { title: tp("recalculateTitle"), body: tp("recalculateBody"), label: tp("recalculate"), call: () => api.hr.recalculatePayRun(id) },
    approve: { title: tp("approveTitle"), body: tp("approveBody", { count: r.employeeCount }), label: tp("approve"), call: () => api.hr.approvePayRun(id) },
    finalize: { title: t("finalizeTitle"), body: t("finalizeBody", { count: r.employeeCount }), label: t("finalize"), call: () => api.hr.finalizePayRun(id) },
  } as const;
  const runConfirm = confirm && confirm !== "delete" ? confirmTexts[confirm] : null;

  return (
    <>
      <PageHeader
        back={back}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {format.date(r.periodStart)} – {format.date(r.periodEnd)}
            <PayRunStatusBadge run={r} />
          </span>
        }
        subtitle={`${correction ? tp("correctionOf", { start: format.date(r.corrects!.periodStart), end: format.date(r.corrects!.periodEnd) }) : t(`payFrequency.${r.payFrequency}`)} · ${t("paidOn", { date: format.date(r.payDate) })}${r.notes ? ` · ${r.notes}` : ""}`}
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
            {r.status === "FINALIZED" && can("PAYROLL", "EDIT") && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setDialog("correct")}>
                <Icon name="pencil" className="h-4 w-4" />
                {tp("correct")}
              </button>
            )}
            {canEdit && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setConfirm("recalculate")}>
                {tp("recalculate")}
              </button>
            )}
            {r.status === "APPROVED" && can("PAYROLL", "EDIT") && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setDialog("return")}>
                {tp("return")}
              </button>
            )}
            {draft && can("PAYROLL", "MANAGE") && (
              <button type="button" className="btn btn-primary btn-sm" disabled={!r.canApprove} title={r.approveBlocked ? tp("samePerson") : undefined} onClick={() => setConfirm("approve")}>
                <Icon name="check" className="h-4 w-4" />
                {tp("approve")}
              </button>
            )}
            {r.canFinalize && (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => setConfirm("finalize")}>
                <Icon name="check" className="h-4 w-4" />
                {t("finalize")}
              </button>
            )}
          </span>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
        {[
          { label: t("employees"), value: String(r.employeeCount) },
          { label: t("totalGross"), value: money(r.totalGross) },
          { label: tp("totalTaxes"), value: money(r.totalTaxes) },
          { label: t("totalDeductions"), value: money(r.totalDeductions) },
          { label: t("totalNet"), value: money(r.totalNet) },
          { label: tp("totalEmployerTaxes"), value: money(r.totalEmployerTaxes) },
        ].map((stat) => (
          <div key={stat.label} className="card p-4">
            <p className="text-xs font-medium text-text-muted">{stat.label}</p>
            <p className="font-display text-2xl font-extrabold tabular-nums">{stat.value}</p>
          </div>
        ))}
      </div>
      <WorkflowNotice run={r} />
      {r.payslips.some((p) => p.taxTablesOutdated) && (
        <p className="mb-4 rounded-lg bg-warning/10 px-4 py-3 text-sm">{tp("tablesOutdated", { year: r.payslips.find((p) => p.taxTablesOutdated)!.taxYear ?? "" })}</p>
      )}
      {draft && r.payslips.some((p) => p.timesheet && p.timesheet.approved < p.timesheet.expected) && (
        <p className="mb-4 rounded-lg bg-warning/10 px-4 py-3 text-sm">
          {t("timesheetsMissing", { names: r.payslips.filter((p) => p.timesheet && p.timesheet.approved < p.timesheet.expected).map((p) => p.employee.name).join(", ") })}{" "}
          <Link href="/admin/hr/attendance?view=timesheets" className="font-semibold text-brand-text hover:underline">
            {t("openTimesheets")}
          </Link>
        </p>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[50rem] text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-text-faint">
              <th className="px-5 py-3 font-semibold">{t("employee")}</th>
              <th className="px-3 py-3 font-semibold">{t("fields.payType")}</th>
              <th className="px-3 py-3 text-right font-semibold">{t("hours")}</th>
              <th className="px-3 py-3 text-right font-semibold">{t("gross")}</th>
              <th className="px-3 py-3 text-right font-semibold">{tp("taxes")}</th>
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
                <td className="px-3 py-3 text-right tabular-nums text-text-muted">{money(p.taxes)}</td>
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
          correction={correction}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void run.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={runConfirm !== null}
        title={runConfirm?.title ?? ""}
        body={runConfirm?.body ?? ""}
        confirmLabel={runConfirm?.label ?? ""}
        pending={action.pending}
        error={action.errorFor("status") ?? action.errorFor("payslips") ?? action.formError}
        onConfirm={() =>
          void action.submit(runConfirm!.call).then((next) => {
            if (!next) return;
            run.setData(next);
            setConfirm(null);
          })
        }
        onClose={() => setConfirm(null)}
      />
      {dialog === "return" && (
        <ReturnDialog
          run={r}
          onClose={() => setDialog(null)}
          onDone={(next) => {
            run.setData(next);
            setDialog(null);
          }}
        />
      )}
      {dialog === "correct" && <CorrectionDialog run={r} onClose={() => setDialog(null)} onDone={(next) => router.push(`/admin/hr/payroll/${next.id}`)} />}
      <ConfirmDialog
        open={confirm === "delete"}
        title={t("deletePayRunTitle")}
        body={t("deletePayRunBody")}
        confirmLabel={t("delete")}
        pending={removal.pending}
        error={removal.errorFor("status") ?? removal.formError}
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

/** Where the run stands in the workflow: prepared, approved, finalized, sent back, corrections. */
function WorkflowNotice({ run: r }: { run: PayRunDetail }) {
  const t = useTranslations("hr");
  const tp = useTranslations("payroll");
  const format = useFormat();
  return (
    <div className="mb-4 flex flex-col gap-2">
      {r.status === "DRAFT" && r.returnedReason && (
        <p className="rounded-lg bg-error/10 px-4 py-3 text-sm">
          <span className="font-semibold">{tp("returnedNotice")}</span> {r.returnedReason}
        </p>
      )}
      {r.status === "DRAFT" && <p className="rounded-lg bg-warning/10 px-4 py-3 text-sm">{r.kind === "CORRECTION" ? tp("correctionNotice") : t("draftNotice")}</p>}
      {r.status === "DRAFT" && r.approveBlocked === "SAME_PERSON" && <p className="rounded-lg bg-info/10 px-4 py-3 text-sm">{tp("samePerson")}</p>}
      {r.status === "APPROVED" && <p className="rounded-lg bg-info/10 px-4 py-3 text-sm">{tp("approvedNotice")}</p>}
      <p className="text-xs text-text-muted">
        {[
          r.preparedBy ? tp("preparedBy", { name: r.preparedBy }) : null,
          r.approvedBy && r.approvedAt ? tp("approvedBy", { name: r.approvedBy, date: format.date(r.approvedAt) }) : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {r.corrections.length > 0 && (
        <p className="text-sm">
          {tp("correctionsMade")}{" "}
          {r.corrections.map((c, i) => (
            <span key={c.id}>
              {i > 0 && ", "}
              <Link href={`/admin/hr/payroll/${c.id}`} className="font-semibold text-brand-text hover:underline">
                {tp("paidOnShort", { date: format.date(c.payDate) })} ({tp(`status.${c.status}`)})
              </Link>
            </span>
          ))}
        </p>
      )}
      {r.corrects && (
        <p className="text-sm">
          <Link href={`/admin/hr/payroll/${r.corrects.id}`} className="font-semibold text-brand-text hover:underline">
            {tp("openOriginal")}
          </Link>
        </p>
      )}
    </div>
  );
}
