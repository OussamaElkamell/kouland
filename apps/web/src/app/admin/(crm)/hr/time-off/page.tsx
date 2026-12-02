"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { LEAVE_VIEWS, type LeaveRequest, type LeaveType } from "@kouland/contracts";
import { Field, Icon, Input } from "@kouland/ui";
import { HrTabs, LeaveDates, LeaveStatusBadge, Section } from "@/admin/hr/hr-ui";
import { DecisionDialog, LeaveFields } from "@/admin/hr/leave-ui";
import { useLoad, useSubmit } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { Badge, EmptyState, ErrorNotice, FormError, LoadingRows, Modal, PageHeader, Pagination, Select, rowLink } from "@/admin/ui";
import { api } from "@/lib/api";

/** HR: every time-off request (pending first), adding time off for someone, and the types of time off. */
export default function TimeOffPage() {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const { can } = useCan();
  const canEdit = can("HR", "EDIT");
  const [view, setView] = useState<(typeof LEAVE_VIEWS)[number]>("pending");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [deciding, setDeciding] = useState<{ request: LeaveRequest; status: "APPROVED" | "REFUSED" } | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => setPage(1), [q, view]);
  const list = useLoad(() => api.hr.leaveRequests({ view, q: q || undefined, page, pageSize: 25 }), [view, q, page]);
  const cancel = useSubmit();

  if (!can("HR", "VIEW")) return <ErrorNotice message={t("noAccess")} />;

  return (
    <>
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          canEdit && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setAdding(true)}>
              <Icon name="plus" className="h-4 w-4" />
              {t("addTimeOff")}
            </button>
          )
        }
      />
      <HrTabs active="time-off" />
      <div className="flex flex-col gap-6">
        <div className="card overflow-hidden">
          <div className="flex gap-1 overflow-x-auto border-b px-3 pt-2" role="tablist">
            {LEAVE_VIEWS.map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={view === item}
                onClick={() => setView(item)}
                className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold ${view === item ? "border-brand text-text" : "border-transparent text-text-muted hover:text-text"}`}
              >
                {t(`leaveViews.${item}`)}
              </button>
            ))}
          </div>
          <div className="border-b p-4">
            <div className="relative">
              <label htmlFor="leave-search" className="sr-only">
                {tc("search")}
              </label>
              <input id="leave-search" type="search" className="input !pl-9" placeholder={t("searchEmployee")} value={search} onChange={(e) => setSearch(e.target.value)} />
              <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-faint" />
            </div>
          </div>
          <FormError message={cancel.formError} />
          {list.error ? (
            <div className="p-4">
              <ErrorNotice message={list.error.message} onRetry={list.reload} />
            </div>
          ) : !list.data ? (
            <LoadingRows rows={5} />
          ) : list.data.items.length === 0 ? (
            <EmptyState icon="calendar" title={view === "pending" ? t("noPending") : t("noRequests")} />
          ) : (
            <>
              <ul className="divide-y">
                {list.data.items.map((r) => (
                  <li key={r.id} {...rowLink} className="group flex cursor-pointer flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3.5 hover:bg-surface-2/40">
                    <div className="min-w-0 flex-1">
                      <Link href={`/admin/hr/employees/${r.employee.id}`} data-row-link className="font-semibold group-hover:text-brand-text">
                        {r.employee.name}
                      </Link>
                      <p className="mt-0.5 text-xs text-text-muted">
                        {r.leaveType.name} · <LeaveDates request={r} />
                        {r.reason ? ` · ${r.reason}` : ""}
                      </p>
                      {r.decidedBy && <p className="text-xs text-text-faint">{t("decidedBy", { name: r.decidedBy.name })}{r.decisionNote ? ` · ${r.decisionNote}` : ""}</p>}
                    </div>
                    <span className="flex flex-wrap items-center gap-2">
                      <LeaveStatusBadge status={r.status} />
                      {canEdit && r.status === "PENDING" && (
                        <>
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => setDeciding({ request: r, status: "REFUSED" })}>
                            {t("refuse")}
                          </button>
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => setDeciding({ request: r, status: "APPROVED" })}>
                            {t("approve")}
                          </button>
                        </>
                      )}
                      {canEdit && r.status === "APPROVED" && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={cancel.pending}
                          onClick={() =>
                            void cancel
                              .submit(async () => {
                                await api.hr.cancelLeave(r.id);
                                return true;
                              })
                              .then((ok) => {
                                if (ok) void list.reload();
                              })
                          }
                        >
                          {t("cancelLeave")}
                        </button>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="border-t p-4">
                <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={setPage} />
              </div>
            </>
          )}
        </div>
        <LeaveTypes canEdit={canEdit} />
      </div>

      {deciding && (
        <DecisionDialog
          request={deciding.request}
          status={deciding.status}
          onClose={() => setDeciding(null)}
          onDone={() => {
            setDeciding(null);
            void list.reload();
          }}
        />
      )}
      {adding && (
        <AddTimeOff
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            void list.reload();
          }}
        />
      )}
    </>
  );
}

function AddTimeOff({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const options = useLoad(() => api.hr.employeeOptions(), []);
  const types = useLoad(() => api.hr.leaveTypes(), []);
  const [values, setValues] = useState({ employeeId: "", leaveTypeId: "", startDate: "", endDate: "", reason: "" });
  const form = useSubmit();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const done = await form.submit(() => api.hr.createLeave(values));
    if (done) onDone();
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("addTimeOff")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="add-leave-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      <form id="add-leave-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <Field htmlFor="leave-employee" label={t("employee")} error={form.errorFor("employeeId")}>
          <Select id="leave-employee" value={values.employeeId} onChange={(v) => setValues({ ...values, employeeId: v })} invalid={!!form.errorFor("employeeId")}>
            <option value="">{t("choose")}</option>
            {(options.data?.employees ?? []).map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </Field>
        <LeaveFields values={values} onChange={(next) => setValues({ ...values, ...next })} types={types.data ?? []} errorFor={form.errorFor} />
      </form>
    </Modal>
  );
}

function LeaveTypes({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("hr");
  const types = useLoad(() => api.hr.leaveTypes(true), []);
  const [editing, setEditing] = useState<LeaveType | "new" | null>(null);
  return (
    <Section
      title={t("leaveTypes")}
      actions={
        canEdit && (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing("new")}>
            <Icon name="plus" className="h-4 w-4" />
            {t("addLeaveType")}
          </button>
        )
      }
    >
      {!types.data ? (
        <LoadingRows rows={2} />
      ) : types.data.length === 0 ? (
        <p className="text-sm text-text-muted">{t("noLeaveTypesHr")}</p>
      ) : (
        <ul className="divide-y">
          {types.data.map((type) => (
            <li key={type.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
              <span className="min-w-0 flex-1 font-semibold">{type.name}</span>
              <span className="text-text-muted">{type.daysPerYear > 0 ? t("daysPerYearValue", { days: type.daysPerYear }) : t("unlimited")}</span>
              <Badge tone={type.paid ? "success" : "neutral"}>{type.paid ? t("paid") : t("unpaid")}</Badge>
              {!type.isActive && <Badge tone="neutral">{t("inactive")}</Badge>}
              {canEdit && (
                <button type="button" className="text-xs font-semibold text-brand-text hover:underline" onClick={() => setEditing(type)}>
                  {t("edit")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <LeaveTypeDialog
          type={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void types.reload();
          }}
        />
      )}
    </Section>
  );
}

function LeaveTypeDialog({ type, onClose, onSaved }: { type: LeaveType | null; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const [values, setValues] = useState({ name: type?.name ?? "", paid: type?.paid ?? true, daysPerYear: String(type?.daysPerYear ?? 0), isActive: type?.isActive ?? true });
  const form = useSubmit();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = { ...values, daysPerYear: Number(values.daysPerYear) };
    const done = await form.submit(() => (type ? api.hr.updateLeaveType(type.id, body) : api.hr.createLeaveType(body)));
    if (done) onSaved();
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={type ? t("editLeaveType") : t("addLeaveType")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="leave-type-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      <form id="leave-type-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <Field htmlFor="type-name" label={t("leaveTypeName")} error={form.errorFor("name")}>
          <Input id="type-name" value={values.name} maxLength={60} placeholder="PTO" onChange={(e) => setValues({ ...values, name: e.target.value })} invalid={!!form.errorFor("name")} />
        </Field>
        <Field htmlFor="type-days" label={t("daysPerYear")} hint={t("daysPerYearHint")} error={form.errorFor("daysPerYear")}>
          <Input id="type-days" type="number" min={0} max={365} step={0.5} value={values.daysPerYear} onChange={(e) => setValues({ ...values, daysPerYear: e.target.value })} />
        </Field>
        <label className="checkbox-row text-sm">
          <input type="checkbox" checked={values.paid} onChange={(e) => setValues({ ...values, paid: e.target.checked })} />
          {t("paidLabel")}
        </label>
        <label className="checkbox-row text-sm">
          <input type="checkbox" checked={values.isActive} onChange={(e) => setValues({ ...values, isActive: e.target.checked })} />
          {t("activeLabel")}
        </label>
      </form>
    </Modal>
  );
}
