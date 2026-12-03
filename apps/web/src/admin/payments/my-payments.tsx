"use client";

import { useTranslations } from "next-intl";
import { paymentNumber } from "@kouland/contracts";
import { Section, useMoney } from "@/admin/hr/hr-ui";
import { useFormat, useLoad } from "@/admin/hooks";
import { Badge, ErrorNotice, LoadingRows } from "@/admin/ui";
import { api } from "@/lib/api";
import { PAYMENT_STATUS_TONE } from "./payment-ui";

/** My HR: payments made to the signed-in person outside payroll (bonuses, reimbursements…). Read-only. */
export function MyPayments() {
  const t = useTranslations("myHr");
  const tp = useTranslations("payments");
  const format = useFormat();
  const money = useMoney();
  const payments = useLoad(() => api.payments.mine(), []);

  return (
    <Section title={t("myPayments")}>
      <p className="-mt-2 mb-3 text-xs text-text-muted">{t("myPaymentsHint")}</p>
      {payments.error ? (
        <ErrorNotice message={payments.error.message} onRetry={payments.reload} />
      ) : !payments.data ? (
        <LoadingRows rows={2} />
      ) : payments.data.length === 0 ? (
        <p className="text-sm text-text-muted">{t("noPayments")}</p>
      ) : (
        <ul className="divide-y">
          {payments.data.map((p) => (
            <li key={p.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
              <span className="min-w-0">
                <span className="block truncate font-semibold">{p.description}</span>
                <span className="block text-xs text-text-muted">
                  {[
                    paymentNumber(p.number),
                    p.status === "PAID" && p.paidOn ? format.date(p.paidOn) : null,
                    p.status === "PAID" && p.method ? tp(`method.${p.method}`) : null,
                    p.status === "PAID" && p.reference ? p.reference : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="tabular-nums font-semibold">{money(p.amount, p.currency)}</span>
                <Badge tone={PAYMENT_STATUS_TONE[p.status]}>{p.status === "PENDING" ? t("paymentOnItsWay") : tp(`status.${p.status}`)}</Badge>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
