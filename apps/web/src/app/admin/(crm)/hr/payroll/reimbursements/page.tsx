"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { REIMBURSEMENT_VIEWS, type Reimbursement } from "@kouland/contracts";
import { Field, Textarea } from "@kouland/ui";
import { HrTabs, useMoney } from "@/admin/hr/hr-ui";
import { ReceiptLink, ReimbursementBadge } from "@/admin/hr/portal-ui";
import { useFormat, useLoad, useSubmit, useUrlState } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { EmptyState, ErrorNotice, FormError, LoadingRows, Modal, PageHeader } from "@/admin/ui";
import { api } from "@/lib/api";

type Decision = { item: Reimbursement; status: "APPROVED" | "REFUSED" };

/** Payroll → Reimbursements: what employees spent for the company. Approved ones go into their next pay run. */
export default function ReimbursementsPage() {
  const t = useTranslations("portal");
  const th = useTranslations("hr");
  const format = useFormat();
  const money = useMoney();
  const { can } = useCan();
  const [url, setUrl] = useUrlState({ view: "pending" });
  const view = REIMBURSEMENT_VIEWS.find((v) => v === url.view) ?? "pending";
  const list = useLoad(() => api.hr.reimbursements(view), [view]);
  const [deciding, setDeciding] = useState<Decision | null>(null);

  if (!can("PAYROLL", "VIEW")) return <ErrorNotice message={th("noAccess")} />;

  return (
    <>
      <PageHeader title={t("reimbursements")} subtitle={t("reimbursementsSubtitle")} back={{ href: "/admin/hr/payroll", label: th("tabs.payroll") }} />
      <HrTabs active="payroll" />
      <div className="mb-5 flex flex-wrap gap-2">
        {REIMBURSEMENT_VIEWS.map((v) => (
          <button key={v} type="button" aria-pressed={view === v} onClick={() => setUrl({ view: v })} className={`btn btn-sm ${view === v ? "btn-secondary" : "btn-outline"}`}>
            {t(`reimbursementViews.${v}`)}
          </button>
        ))}
      </div>
      <div className="card overflow-hidden">
        {list.error ? (
          <div className="p-4">
            <ErrorNotice message={list.error.message} onRetry={list.reload} />
          </div>
        ) : !list.data ? (
          <LoadingRows rows={4} />
        ) : list.data.length === 0 ? (
          <EmptyState icon="money" title={t(`reimbursementsEmpty.${view}`)} />
        ) : (
          <ul className="divide-y">
            {list.data.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 text-sm">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="font-semibold">{item.employee.name}</p>
                  <p className="break-words">{item.description}</p>
                  <p className="text-xs text-text-muted">
                    {format.date(item.expenseDate)} · <ReceiptLink item={item} />
                    {item.decidedBy ? ` · ${th("decidedBy", { name: item.decidedBy })}` : ""}
                  </p>
                  {item.decisionNote && <p className="mt-0.5 text-xs text-text-muted">“{item.decisionNote}”</p>}
                </div>
                <span className="font-semibold tabular-nums">{money(item.amount, item.currency)}</span>
                {item.canDecide ? (
                  <span className="flex gap-2">
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setDeciding({ item, status: "REFUSED" })}>
                      {th("refuse")}
                    </button>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setDeciding({ item, status: "APPROVED" })}>
                      {th("approve")}
                    </button>
                  </span>
                ) : (
                  <ReimbursementBadge item={item} />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {deciding && (
        <DecideDialog
          decision={deciding}
          onClose={() => setDeciding(null)}
          onDone={() => {
            setDeciding(null);
            void list.reload();
          }}
        />
      )}
    </>
  );
}

function DecideDialog({ decision: { item, status }, onClose, onDone }: { decision: Decision; onClose: () => void; onDone: () => void }) {
  const t = useTranslations("portal");
  const th = useTranslations("hr");
  const tc = useTranslations("common");
  const money = useMoney();
  const [note, setNote] = useState("");
  const form = useSubmit();
  const approve = status === "APPROVED";
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await form.submit(() => api.hr.decideReimbursement(item.id, { status, note }))) onDone();
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={approve ? t("approveReimbursement") : t("refuseReimbursement")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="decide-reimbursement" className={approve ? "btn btn-primary" : "btn btn-danger-outline"} disabled={form.pending}>
            {form.pending ? tc("working") : approve ? th("approve") : th("refuse")}
          </button>
        </>
      }
    >
      <form id="decide-reimbursement" onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <FormError message={form.errorFor("status") ?? form.formError} />
        <p className="text-sm">
          {item.employee.name} · {item.description} · <span className="font-semibold tabular-nums">{money(item.amount, item.currency)}</span>
        </p>
        {approve && <p className="text-sm text-text-muted">{t("approveHint")}</p>}
        <Field htmlFor="decide-note" label={th("noteToEmployee")} optionalLabel={approve ? tc("optional") : undefined} error={form.errorFor("note")}>
          <Textarea id="decide-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}
