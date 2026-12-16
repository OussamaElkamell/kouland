"use client";

import Image from "next/image";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import type { Payslip, PayslipDetail } from "@kouland/contracts";
import { Icon } from "@kouland/ui";
import { useMoney } from "@/admin/hr/hr-ui";
import { PaystubButtons } from "@/admin/hr/portal-ui";
import { YtdTable, useLineName } from "@/admin/hr/payroll-ui";
import { useFormat, useLoad } from "@/admin/hooks";
import { ErrorNotice, LoadingRows } from "@/admin/ui";
import { api } from "@/lib/api";

/** A payslip on screen, with its PDF once the run is finalized. HR sees every one; an employee sees their own once finalized. */
export default function PayslipPage() {
  const t = useTranslations("hr");
  const tp = useTranslations("payroll");
  const tq = useTranslations("portal");
  const name = useLineName();
  const format = useFormat();
  const money = useMoney();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const payslip = useLoad(() => api.hr.payslip(id), [id]);

  if (payslip.error) return <ErrorNotice message={payslip.error.status === 404 ? t("payslipNotFound") : payslip.error.message} onRetry={payslip.reload} />;
  if (!payslip.data) return <LoadingRows rows={8} />;
  const p: PayslipDetail = payslip.data;
  const earnings = p.lines.filter((l) => l.kind === "EARNING");
  const deductions = p.lines.filter((l) => l.kind === "DEDUCTION");
  const taxes = p.lines.filter((l) => l.kind === "TAX");
  const employer = p.lines.filter((l) => l.kind === "EMPLOYER");

  const table = (title: string, lines: Payslip["lines"], total: number) => (
    <div>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-text-faint">{title}</h3>
      <table className="w-full text-sm">
        <tbody className="divide-y">
          {lines.length === 0 ? (
            <tr>
              <td className="py-2 text-text-muted">—</td>
            </tr>
          ) : (
            lines.map((l, i) => (
              <tr key={i}>
                <td className="py-2">
                  {name(l)}
                  {l.hours !== null && l.rate !== null && <span className="block text-xs text-text-muted">{tp("hoursAtRate", { hours: l.hours, rate: money(l.rate, p.currency) })}</span>}
                  {l.percent !== null && <span className="block text-xs text-text-muted">{tp("percentOfGross", { percent: l.percent })}</span>}
                </td>
                <td className="py-2 text-right tabular-nums">{money(l.amount, p.currency)}</td>
              </tr>
            ))
          )}
          <tr className="font-semibold">
            <td className="py-2">{t("total")}</td>
            <td className="py-2 text-right tabular-nums">{money(total, p.currency)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex flex-wrap justify-between gap-2 print:hidden">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => router.back()}>
          <Icon name="arrow" className="h-4 w-4 rotate-180" />
          {t("back")}
        </button>
        {p.payRun.status === "FINALIZED" ? (
          <PaystubButtons payslipId={p.id} currency={p.currency} />
        ) : (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => window.print()}>
            <Icon name="document" className="h-4 w-4" />
            {t("printPayslip")}
          </button>
        )}
      </div>
      {p.payRun.status !== "FINALIZED" && <p className="mb-4 rounded-lg bg-warning/10 px-4 py-3 text-sm print:hidden">{t("payslipDraft")}</p>}

      <article className="card p-6 sm:p-10 print:border-0 print:p-0 print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b pb-6">
          <div>
            {p.company.showLogo && <Image src="/brand/kouland-technology-logo.png" alt="" width={828} height={261} className="mb-2 h-10 w-auto" />}
            <p className={p.company.showLogo ? "text-xs font-semibold" : "font-display text-lg font-bold"}>{p.company.name}</p>
            <p className="whitespace-pre-line text-xs text-text-muted">{[p.company.address, p.company.phone, p.company.taxId && tq("taxIdValue", { id: p.company.taxId })].filter(Boolean).join("\n")}</p>
          </div>
          <div className="sm:text-right">
            <h1 className="font-display text-2xl font-extrabold">{t("payslip")}</h1>
            {p.document && (
              <p className="text-sm font-semibold tabular-nums">
                {p.document.number}
                {p.document.version > 1 && ` · ${tq("version", { version: p.document.version })}`}
              </p>
            )}
            <p className="text-sm text-text-muted">
              {format.date(p.payRun.periodStart)} – {format.date(p.payRun.periodEnd)}
            </p>
            <p className="text-sm text-text-muted">{t("paidOn", { date: format.date(p.payRun.payDate) })}</p>
          </div>
        </header>

        <section className="grid gap-4 border-b py-6 text-sm sm:grid-cols-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-text-faint">{t("employee")}</p>
            <p className="mt-1 font-semibold">{p.employee.name}</p>
            <p className="text-text-muted">{p.jobTitle}</p>
          </div>
          <div className="sm:text-right">
            <p className="text-xs font-semibold uppercase tracking-wide text-text-faint">{t("form.pay")}</p>
            <p className="mt-1">
              {p.payType === "HOURLY" ? t("perHour", { amount: money(p.payRate, p.currency) }) : t("perYear", { amount: money(p.payRate, p.currency) })} · {t(`payFrequency.${p.payFrequency}`)}
            </p>
            {p.hours !== null && <p className="text-text-muted">{t("hoursValue", { hours: p.hours })}</p>}
          </div>
        </section>

        <section className="grid gap-8 py-6 sm:grid-cols-2">
          {table(t("earnings"), earnings, p.gross)}
          <div className="flex flex-col gap-6">
            {table(tp("taxes"), taxes, p.taxes)}
            {table(t("deductionsLabel"), deductions, p.deductions)}
          </div>
        </section>

        <footer className="flex items-center justify-between rounded-xl bg-surface-2 px-5 py-4 print:border">
          <span className="font-semibold">{t("netPay")}</span>
          <span className="font-display text-2xl font-extrabold tabular-nums">{money(p.net, p.currency)}</span>
        </footer>
        {employer.length > 0 && (
          <section className="mt-6 border-t pt-6">
            {table(tp("employerTaxes"), employer, p.employerTaxes)}
            <p className="mt-1 text-xs text-text-muted">{tp("employerHint")}</p>
          </section>
        )}
        {p.ytd && (
          <section className="mt-6 border-t pt-6">
            <h2 className="mb-4 font-display text-lg font-bold">{tp("ytdOn", { year: p.ytd.year })}</h2>
            <YtdTable ytd={p.ytd} currency={p.currency} />
          </section>
        )}
        {p.taxTablesOutdated && <p className="mt-6 rounded-lg bg-warning/10 px-4 py-3 text-sm print:hidden">{tp("tablesOutdated", { year: p.taxYear ?? "" })}</p>}
        <p className="mt-6 text-xs text-text-faint">{tq("issuedBy", { company: p.company.name.replace(/\.$/, "") })}</p>
      </article>
    </div>
  );
}
