"use client";

import { useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { DOCUMENT_ACCEPT, DOCUMENT_CATEGORIES, type EmployeeDetail, type EmployeeStatus, type LeaveBalance } from "@kouland/contracts";
import { Field, Icon, Input } from "@kouland/ui";
import { EmployeePhoto, HistorySection, PayCard, PayDetailsCard, statusActions, StatusDialog } from "@/admin/hr/employee-sections";
import { EmployeePayItems, YtdSection } from "@/admin/hr/payroll-ui";
import { Balances, EMPLOYEE_STATUS_TONE, LeaveDates, LeaveStatusBadge, Section, useJurisdiction, useMoney } from "@/admin/hr/hr-ui";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { EmployeePayments } from "@/admin/payments/employee-payments";
import { useCan } from "@/admin/session";
import { Badge, ConfirmDialog, DetailList, ErrorNotice, FormError, LoadingRows, Modal, PageHeader, Select, rowLink } from "@/admin/ui";
import { api } from "@/lib/api";

export default function EmployeePage() {
  const t = useTranslations("hr");
  const tp = useTranslations("payroll");
  const format = useFormat();
  const money = useMoney();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { can } = useCan();
  const employee = useLoad(() => api.hr.employee(id), [id]);
  const timeOff = useLoad(() => api.hr.employeeTimeOff(id), [id]);
  const seesPay = can("PAYROLL", "VIEW");
  const payslips = useLoad(() => (seesPay ? api.hr.employeePayslips(id) : Promise.resolve([])), [id, seesPay]);
  const jurisdiction = useJurisdiction();
  const removal = useSubmit();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [allowance, setAllowance] = useState<LeaveBalance | null>(null);
  const [statusTo, setStatusTo] = useState<EmployeeStatus | null>(null);
  // Bumped after a change so the history reloads.
  const [version, setVersion] = useState(0);
  const changed = (saved: EmployeeDetail) => {
    employee.setData(saved);
    setVersion((v) => v + 1);
  };

  const back = { href: "/admin/hr", label: t("title") };
  if (!can("HR", "VIEW")) return <ErrorNotice message={t("noAccess")} />;
  if (employee.error) {
    return (
      <>
        <PageHeader title={t("title")} back={back} />
        <ErrorNotice message={employee.error.status === 404 ? t("notFound") : employee.error.message} onRetry={employee.reload} />
      </>
    );
  }
  if (!employee.data) return <LoadingRows rows={8} />;
  const e: EmployeeDetail = employee.data;
  const canEdit = can("HR", "EDIT");
  const address = [e.addressLine, [e.city, e.state, e.postalCode].filter(Boolean).join(" "), e.country].filter(Boolean).join(", ");

  async function remove() {
    const done = await removal.submit(async () => {
      await api.hr.removeEmployee(id);
      return true;
    });
    if (done) router.push("/admin/hr");
  }

  return (
    <>
      <PageHeader
        back={back}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {e.name}
            {e.preferredName && <span className="text-base font-medium text-text-muted">({e.preferredName})</span>}
            <Badge tone={EMPLOYEE_STATUS_TONE[e.status]}>{t(`status.${e.status}`)}</Badge>
          </span>
        }
        subtitle={[e.employeeNumber, e.jobTitle, e.department?.name, t(`employmentType.${e.employmentType}`)].filter(Boolean).join(" · ")}
        actions={
          <span className="flex flex-wrap gap-2">
            {canEdit && (
              <Link href={`/admin/hr/employees/${id}/edit`} className="btn btn-outline btn-sm">
                <Icon name="pencil" className="h-4 w-4" />
                {t("edit")}
              </Link>
            )}
            {can("HR", "MANAGE") && (
              <button type="button" className="btn btn-danger-outline btn-sm" onClick={() => setConfirmDelete(true)}>
                <Icon name="trash" className="h-4 w-4" />
                {t("delete")}
              </button>
            )}
          </span>
        }
      />

      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <EmployeePhoto employee={e} canEdit={canEdit} onChange={employee.reload} />
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            {statusActions(e.status).map((status) => (
              <button
                key={status}
                type="button"
                className={status === "TERMINATED" || status === "SUSPENDED" ? "btn btn-danger-outline btn-sm" : "btn btn-outline btn-sm"}
                onClick={() => setStatusTo(status)}
              >
                {t(`statusAction.${status}`)}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex flex-col gap-6">
          <Section title={t("form.job")}>
            <DetailList
              items={[
                { label: t("fields.employeeNumber"), value: e.employeeNumber },
                { label: t("fields.legalName"), value: [e.firstName, e.middleName, e.lastName].filter(Boolean).join(" ") },
                { label: t("fields.jobTitle"), value: e.jobTitle },
                { label: t("fields.workArrangement"), value: t(`workArrangement.${e.workArrangement}`) },
                { label: t("fields.schedule"), value: e.schedule?.name ?? t("noSchedule") },
                { label: t("fields.taxJurisdiction"), value: jurisdiction(e.taxCountry, e.taxRegion) },
                { label: t("fields.overtime"), value: e.overtimeExempt ? t("overtimeExempt") : t("overtimePaid") },
                { label: t("fields.department"), value: e.department?.name },
                { label: t("fields.manager"), value: e.manager && <Link href={`/admin/hr/employees/${e.manager.id}`} className="font-semibold text-brand-text hover:underline">{e.manager.name}</Link> },
                { label: t("fields.reports"), value: e.reports.length ? e.reports.map((r) => r.name).join(", ") : null },
                { label: t("fields.startDate"), value: format.date(e.startDate) },
                { label: t("fields.endDate"), value: e.endDate ? format.date(e.endDate) : null },
                { label: t("fields.account"), value: e.user?.name ?? t("noAccount") },
              ]}
            />
          </Section>

          <Section title={t("form.contact")}>
            <DetailList
              items={[
                { label: t("fields.workEmail"), value: e.workEmail && <a href={`mailto:${e.workEmail}`} className="font-semibold text-brand-text hover:underline">{e.workEmail}</a> },
                { label: t("fields.personalEmail"), value: e.personalEmail },
                { label: t("fields.phone"), value: e.phone && <a href={`tel:${e.phone}`}>{e.phone}</a> },
                { label: t("fields.dateOfBirth"), value: e.dateOfBirth ? format.date(e.dateOfBirth) : null },
                { label: t("fields.address"), value: address || null },
                { label: t("form.emergency"), value: e.emergencyName ? `${e.emergencyName}${e.emergencyRelation ? ` (${e.emergencyRelation})` : ""}${e.emergencyPhone ? ` · ${e.emergencyPhone}` : ""}` : null },
              ]}
            />
            {e.notes && (
              <div className="mt-5 border-t pt-5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-text-faint">{t("fields.notes")}</h3>
                <p className="mt-1 whitespace-pre-line text-sm">{e.notes}</p>
              </div>
            )}
          </Section>

          <Section title={t("timeOff")}>
            {timeOff.error ? (
              <ErrorNotice message={timeOff.error.message} onRetry={timeOff.reload} />
            ) : !timeOff.data ? (
              <LoadingRows rows={3} />
            ) : (
              <>
                <Balances balances={timeOff.data.balances} onEdit={canEdit ? setAllowance : undefined} />
                <h3 className="mb-2 mt-6 text-sm font-semibold">{t("requests")}</h3>
                {timeOff.data.requests.length === 0 ? (
                  <p className="text-sm text-text-muted">{t("noRequests")}</p>
                ) : (
                  <ul className="divide-y">
                    {timeOff.data.requests.map((r) => (
                      <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                        <span>
                          <span className="font-semibold">{r.leaveType.name}</span>
                          <span className="block text-xs text-text-muted">
                            <LeaveDates request={r} />
                          </span>
                        </span>
                        <LeaveStatusBadge status={r.status} />
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </Section>

          <HistorySection employeeId={e.id} version={version} />

          {can("PAYMENTS", "VIEW") && seesPay && <EmployeePayments employee={{ id: e.id, name: e.name, currency: e.currency }} />}
        </div>

        <aside className="flex flex-col gap-6">
          {seesPay && <PayCard employee={e} canEdit={can("PAYROLL", "EDIT")} onSaved={changed} />}
          {seesPay && <PayDetailsCard employee={e} canEdit={can("PAYROLL", "EDIT")} />}
          {seesPay && <EmployeePayItems employeeId={id} canEdit={can("PAYROLL", "EDIT")} />}
          <Documents employee={e} canEdit={canEdit} onChange={employee.reload} />
          {seesPay && (
          <Section title={t("payslips")}>
            {!payslips.data ? (
              <LoadingRows rows={2} />
            ) : payslips.data.length === 0 ? (
              <p className="text-sm text-text-muted">{t("noPayslips")}</p>
            ) : (
              <ul className="divide-y">
                {payslips.data.map((p) => (
                  <li key={p.id} {...rowLink} className="group flex cursor-pointer items-center justify-between gap-2 py-2.5 text-sm">
                    <Link href={`/admin/hr/payslips/${p.id}`} data-row-link className="font-semibold group-hover:text-brand-text">
                      {format.date(p.payRun.periodStart)} – {format.date(p.payRun.periodEnd)}
                      {p.payRun.status !== "FINALIZED" && <span className="ml-2 text-xs font-normal text-text-muted">{t("draft")}</span>}
                      {p.payRun.kind === "CORRECTION" && <span className="ml-2 text-xs font-normal text-text-muted">{tp("correction")}</span>}
                    </Link>
                    <span className="tabular-nums">{money(p.net, p.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          )}
          {seesPay && <YtdSection employeeId={id} currency={e.currency} />}
        </aside>
      </div>

      {allowance && (
        <AllowanceDialog
          employeeId={id}
          balance={allowance}
          onClose={() => setAllowance(null)}
          onSaved={() => {
            setAllowance(null);
            void timeOff.reload();
          }}
        />
      )}
      {statusTo && (
        <StatusDialog
          employee={e}
          status={statusTo}
          onClose={() => setStatusTo(null)}
          onSaved={(saved) => {
            setStatusTo(null);
            changed(saved);
          }}
        />
      )}
      <ConfirmDialog
        open={confirmDelete}
        title={t("deleteTitle", { name: e.name })}
        body={t("deleteBody")}
        confirmLabel={t("delete")}
        pending={removal.pending}
        error={removal.formError}
        onConfirm={() => void remove()}
        onClose={() => setConfirmDelete(false)}
      />
    </>
  );
}

function AllowanceDialog({ employeeId, balance, onClose, onSaved }: { employeeId: string; balance: LeaveBalance; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const [days, setDays] = useState(String(balance.allowed ?? balance.leaveType.daysPerYear));
  const form = useSubmit();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const done = await form.submit(async () => {
      await api.hr.setAllowance(employeeId, { leaveTypeId: balance.leaveType.id, year: balance.year, days: Number(days) });
      return true;
    });
    if (done) onSaved();
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("allowanceTitle", { type: balance.leaveType.name, year: balance.year })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="allowance-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      <form id="allowance-form" onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <FormError message={form.formError} />
        <Field htmlFor="allowance-days" label={t("daysThisYear")} hint={t("allowanceHint", { days: balance.leaveType.daysPerYear })} error={form.errorFor("days")}>
          <Input id="allowance-days" type="number" min={0} max={365} step={0.5} value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

function Documents({ employee, canEdit, onChange }: { employee: EmployeeDetail; canEdit: boolean; onChange: () => void }) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const format = useFormat();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState<(typeof DOCUMENT_CATEGORIES)[number]>("CONTRACT");
  const file = useRef<HTMLInputElement>(null);
  const upload = useSubmit();
  const removal = useSubmit();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const chosen = file.current?.files?.[0];
    const done = await upload.submit(async () => {
      if (!chosen) throw Object.assign(new Error(t("chooseFile")), { fieldErrors: { file: ["required"] } });
      await api.hr.addDocument(employee.id, { name: name || chosen.name, category }, chosen, chosen.name);
      return true;
    });
    if (done) {
      setOpen(false);
      setName("");
      onChange();
    }
  }

  return (
    <Section
      title={t("documents")}
      actions={
        canEdit && (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setOpen(true)}>
            <Icon name="upload" className="h-4 w-4" />
            {t("addDocument")}
          </button>
        )
      }
    >
      {employee.documents.length === 0 ? (
        <p className="text-sm text-text-muted">{t("noDocuments")}</p>
      ) : (
        <ul className="divide-y">
          {employee.documents.map((d) => (
            <li key={d.id} className="flex items-center gap-2 py-2.5 text-sm">
              <Icon name="document" className="h-4 w-4 flex-none text-text-muted" />
              <span className="min-w-0 flex-1">
                <a href={api.hr.documentUrl(employee.id, d.id)} target="_blank" rel="noopener noreferrer" className="block truncate font-semibold hover:text-brand-text">
                  {d.name}
                </a>
                <span className="block truncate text-xs text-text-muted">
                  {t(`documentCategory.${d.category}`)} · {format.date(d.createdAt)}
                </span>
              </span>
              <a href={api.hr.documentUrl(employee.id, d.id, true)} className="btn btn-ghost btn-sm !px-2" aria-label={t("download")}>
                <Icon name="upload" className="h-4 w-4 rotate-180" />
              </a>
              {canEdit && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm !px-2 text-error"
                  aria-label={t("removeDocument")}
                  disabled={removal.pending}
                  onClick={() =>
                    void removal
                      .submit(async () => {
                        await api.hr.removeDocument(employee.id, d.id);
                        return true;
                      })
                      .then((ok) => {
                        if (ok) onChange();
                      })
                  }
                >
                  <Icon name="trash" className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t("addDocument")}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
              {tc("cancel")}
            </button>
            <button type="submit" form="document-form" className="btn btn-primary" disabled={upload.pending}>
              {upload.pending ? tc("working") : t("upload")}
            </button>
          </>
        }
      >
        <form id="document-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <FormError message={upload.formError} />
          <Field htmlFor="document-file" label={t("file")} hint={t("fileHint")} error={upload.errorFor("file")}>
            <input id="document-file" ref={file} type="file" accept={DOCUMENT_ACCEPT} className="input" />
          </Field>
          <Field htmlFor="document-name" label={t("documentName")} hint={t("documentNameHint")} error={upload.errorFor("name")}>
            <Input id="document-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder={t("documentNamePlaceholder")} />
          </Field>
          <Field htmlFor="document-category" label={t("category")}>
            <Select id="document-category" value={category} onChange={(v) => setCategory(v as typeof category)}>
              {DOCUMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t(`documentCategory.${c}`)}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </Modal>
    </Section>
  );
}
