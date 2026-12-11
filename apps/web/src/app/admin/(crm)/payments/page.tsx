"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { PAYMENT_STATUSES, type PaymentParty, type PaymentStatus } from "@kouland/contracts";
import { Icon } from "@kouland/ui";
import { useLoad, useUrlState } from "@/admin/hooks";
import { NewPaymentModal, PaymentList } from "@/admin/payments/payment-ui";
import { useCan } from "@/admin/session";
import { EmptyState, PageHeader } from "@/admin/ui";
import { api } from "@/lib/api";

const PARTIES = ["all", "CUSTOMER", "EMPLOYEE"] as const;

/** Customers' payments (Square links or recorded by hand) and payments to employees outside payroll. */
export default function PaymentsPage() {
  const t = useTranslations("payments");
  const tc = useTranslations("common");
  const { can, isAdmin } = useCan();
  const [state, update] = useUrlState({ party: "all", status: "all", q: "", page: "1" });
  const [search, setSearch] = useState(state.q);
  const [creating, setCreating] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const setup = useLoad(() => (can("PAYMENTS", "VIEW") ? api.payments.setup() : Promise.resolve(undefined)), []);

  if (!can("PAYMENTS", "VIEW")) {
    return (
      <div className="card">
        <EmptyState icon="lock" title={t("noAccess")} />
      </div>
    );
  }

  const parties = PARTIES.filter((party) => party !== "EMPLOYEE" || can("PAYROLL", "VIEW"));
  const party = (parties as readonly string[]).includes(state.party) && state.party !== "all" ? (state.party as PaymentParty) : undefined;
  const status = (PAYMENT_STATUSES as readonly string[]).includes(state.status) ? (state.status as PaymentStatus) : undefined;
  const square = setup.data?.square;

  return (
    <>
      <PageHeader
        title={t("title")}
        subtitle={can("PAYROLL", "VIEW") ? t("subtitle") : t("subtitleCustomers")}
        actions={
          can("PAYMENTS", "EDIT") && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
              <Icon name="plus" className="h-4 w-4" />
              {t("new")}
            </button>
          )
        }
      />

      {isAdmin && square && (!square.enabled || !square.webhookReady) && (
        <div className="mb-4 rounded-xl border border-warning/30 bg-[rgb(var(--color-warning-bg))] px-4 py-3 text-sm">
          <p className="font-semibold">{square.enabled ? t("setup.webhookTitle") : t("setup.squareTitle")}</p>
          <p className="mt-1 text-text-muted">{square.enabled ? t("setup.webhookBody") : t("setup.squareBody")}</p>
          {square.enabled && (
            <p className="mt-2 break-all font-mono text-xs">
              {square.webhookUrl}
            </p>
          )}
        </div>
      )}
      {square?.sandbox && <p className="mb-4 text-xs font-semibold text-warning">{t("sandboxHint")}</p>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {parties.length > 2 && (
          <div className="flex gap-1" role="tablist">
            {parties.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={state.party === id}
                className={`btn btn-sm ${state.party === id ? "btn-primary" : "btn-ghost"}`}
                onClick={() => update({ party: id, page: "1" })}
              >
                {id === "all" ? t("tabs.all") : t(`tabs.${id}`)}
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-1">
          {(["all", ...PAYMENT_STATUSES] as const).map((id) => (
            <button key={id} type="button" className={`btn btn-sm ${state.status === id ? "btn-outline" : "btn-ghost"}`} onClick={() => update({ status: id, page: "1" })}>
              {id === "all" ? t("filters.all") : t(`status.${id}`)}
            </button>
          ))}
        </div>
        <form
          className="relative ml-auto w-full sm:w-64"
          onSubmit={(event) => {
            event.preventDefault();
            update({ q: search.trim(), page: "1" });
          }}
        >
          <input type="search" className="input !pl-9" placeholder={t("searchPlaceholder")} aria-label={tc("search")} value={search} onChange={(e) => setSearch(e.target.value)} onBlur={() => update({ q: search.trim(), page: "1" })} />
          <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-faint" />
        </form>
      </div>

      <PaymentList
        key={refresh}
        party={party}
        status={status}
        q={state.q || undefined}
        page={Number(state.page) || 1}
        onPage={(page) => update({ page: String(page) })}
        setup={setup.data}
      />

      <NewPaymentModal open={creating} onClose={() => setCreating(false)} onCreated={() => setRefresh((value) => value + 1)} setup={setup.data} />
    </>
  );
}
