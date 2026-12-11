"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@kouland/ui";
import { useLoad } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { api } from "@/lib/api";
import { NewPaymentModal, PaymentList } from "./payment-ui";

/** Payments made to an employee outside payroll (bonus, reimbursement…), on their HR page. */
export function EmployeePayments({ employee }: { employee: { id: string; name: string; currency: string } }) {
  const t = useTranslations("payments");
  const { can } = useCan();
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const setup = useLoad(() => api.payments.setup(), []);

  return (
    <section className="card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-bold">{t("title")}</h2>
          <p className="text-xs text-text-muted">{t("employeeSectionHint")}</p>
        </div>
        {can("PAYMENTS", "EDIT") && can("PAYROLL", "EDIT") && (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setCreating(true)}>
            <Icon name="plus" className="h-4 w-4" />
            {t("recordPayment")}
          </button>
        )}
      </div>
      <PaymentList key={refresh} employeeId={employee.id} page={page} onPage={setPage} compact setup={setup.data} />
      <NewPaymentModal open={creating} onClose={() => setCreating(false)} onCreated={() => setRefresh((value) => value + 1)} setup={setup.data} employee={employee} />
    </section>
  );
}
