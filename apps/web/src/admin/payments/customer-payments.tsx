"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "@kouland/ui";
import { useLoad } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { api } from "@/lib/api";
import { NewPaymentModal, PaymentList } from "./payment-ui";

/** A customer's payments on their page, with a button to ask them to pay. */
export function CustomerPayments({ customer, onChange }: { customer: { id: string; name: string; email: string | null }; onChange?: () => void }) {
  const t = useTranslations("payments");
  const { can } = useCan();
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const setup = useLoad(() => api.payments.setup(), []);

  return (
    <section className="card p-5 sm:p-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold">{t("title")}</h2>
        {can("PAYMENTS", "EDIT") && (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setCreating(true)}>
            <Icon name="plus" className="h-4 w-4" />
            {t("request")}
          </button>
        )}
      </div>
      <PaymentList key={refresh} customerId={customer.id} page={page} onPage={setPage} compact setup={setup.data} />
      <NewPaymentModal
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={() => {
          setRefresh((value) => value + 1);
          onChange?.();
        }}
        setup={setup.data}
        customer={customer}
      />
    </section>
  );
}
