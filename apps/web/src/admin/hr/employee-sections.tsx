"use client";

import { useRef, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import {
  BANK_ACCOUNT_TYPES,
  EMPLOYEE_STATUSES,
  FILING_STATUSES,
  PAY_FREQUENCIES,
  PAY_TYPES,
  PAYMENT_METHODS_HR,
  type BankAccount,
  type EmployeeDetail,
  type EmploymentChange,
  type EmploymentEvent,
  type EmployeeStatus,
  type PayDetails,
  type PayDetailsInput,
} from "@kouland/contracts";
import { Field, Icon, Input, Textarea } from "@kouland/ui";
import { DateInput } from "@/components/date-input";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { DetailList, ErrorNotice, FormError, LoadingRows, Modal, Select } from "@/admin/ui";
import { api } from "@/lib/api";
import { EmployeeAvatar, Section, useMoney } from "./hr-ui";

const today = () => new Date().toISOString().slice(0, 10);

/** Shrinks a photo to 512 px on its longest side, as JPEG, before upload (keeps the database small). */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("photo"))), "image/jpeg", 0.85));
}

/** The profile photo, with Change and Remove for HR (edit). */
export function EmployeePhoto({ employee, canEdit, onChange }: { employee: EmployeeDetail; canEdit: boolean; onChange: () => void }) {
  const t = useTranslations("hr");
  const file = useRef<HTMLInputElement>(null);
  const action = useSubmit();
  const [version, setVersion] = useState(() => Date.now());

  async function upload(chosen: File | undefined) {
    if (!chosen) return;
    const done = await action.submit(async () => {
      await api.hr.uploadPhoto(employee.id, await shrink(chosen));
      return true;
    });
    if (file.current) file.current.value = "";
    if (done) {
      setVersion(Date.now());
      onChange();
    }
  }

  async function remove() {
    const done = await action.submit(async () => {
      await api.hr.removePhoto(employee.id);
      return true;
    });
    if (done) onChange();
  }

  return (
    <div className="flex items-center gap-4">
      <EmployeeAvatar employee={employee} src={employee.hasPhoto ? api.hr.photoUrl(employee.id, version) : null} size="lg" />
      {canEdit && (
        <div className="flex flex-col items-start gap-1">
          <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" id="photo-file" onChange={(e) => void upload(e.target.files?.[0])} />
          <label htmlFor="photo-file" className="btn btn-outline btn-sm cursor-pointer">
            <Icon name="upload" className="h-4 w-4" />
            {employee.hasPhoto ? t("photo.change") : t("photo.add")}
          </label>
          {employee.hasPhoto && (
            <button type="button" className="text-xs font-semibold text-error hover:underline" disabled={action.pending} onClick={() => void remove()}>
              {t("photo.remove")}
            </button>
          )}
          {action.formError && <p className="field-error">{action.formError}</p>}
          <p className="text-xs text-text-faint">{t("photo.hint")}</p>
        </div>
      )}
    </div>
  );
}

/** Activate, put on leave, suspend or terminate, with the date and a reason (kept in the history). */
export function StatusDialog({ employee, status, onClose, onSaved }: { employee: EmployeeDetail; status: EmployeeStatus; onClose: () => void; onSaved: (e: EmployeeDetail) => void }) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const form = useSubmit();
  const [effectiveDate, setDate] = useState(today());
  const [reason, setReason] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    const saved = await form.submit(() => api.hr.changeStatus(employee.id, { status, effectiveDate, reason }));
    if (saved) onSaved(saved);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t(`statusAction.${status}Title`, { name: employee.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="status-form" className={status === "TERMINATED" || status === "SUSPENDED" ? "btn btn-danger-outline" : "btn btn-primary"} disabled={form.pending}>
            {form.pending ? tc("saving") : t(`statusAction.${status}`)}
          </button>
        </>
      }
    >
      <form id="status-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <p className="text-sm text-text-muted">{t(`statusAction.${status}Body`)}</p>
        <Field htmlFor="status-date" label={t("effectiveDate")} error={form.errorFor("effectiveDate")}>
          <DateInput id="status-date" value={effectiveDate} onChange={setDate} invalid={!!form.errorFor("effectiveDate")} />
        </Field>
        <Field htmlFor="status-reason" label={t("reasonLabel")} optionalLabel={status === "ACTIVE" ? tc("optional") : undefined} hint={t("reasonHint")} error={form.errorFor("reason")}>
          <Textarea id="status-reason" rows={3} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

/** The other statuses an employee can be moved to, in the order shown. */
export function statusActions(current: EmployeeStatus): EmployeeStatus[] {
  return EMPLOYEE_STATUSES.filter((s) => s !== current);
}

/** Pay (Payroll access): current pay and the Change pay dialog (Payroll edit). */
export function PayCard({ employee, canEdit, onSaved }: { employee: EmployeeDetail; canEdit: boolean; onSaved: (e: EmployeeDetail) => void }) {
  const t = useTranslations("hr");
  const money = useMoney();
  const [open, setOpen] = useState(false);
  if (employee.payType === null || employee.payRate === null || employee.payFrequency === null) return null;
  return (
    <Section
      title={t("form.pay")}
      actions={
        canEdit && (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setOpen(true)}>
            <Icon name="pencil" className="h-4 w-4" />
            {t("changePay")}
          </button>
        )
      }
    >
      {employee.payRate === 0 ? (
        <p className="text-sm text-text-muted">{t("payNotSet")}</p>
      ) : (
        <DetailList
          items={[
            { label: t("fields.payType"), value: t(`payType.${employee.payType}`) },
            { label: employee.payType === "HOURLY" ? t("fields.hourlyRate") : t("fields.annualSalary"), value: money(employee.payRate, employee.currency) },
            { label: t("fields.payFrequency"), value: t(`payFrequency.${employee.payFrequency}`) },
          ]}
        />
      )}
      {open && (
        <PayDialog
          employee={employee}
          onClose={() => setOpen(false)}
          onSaved={(saved) => {
            setOpen(false);
            onSaved(saved);
          }}
        />
      )}
    </Section>
  );
}

function PayDialog({ employee, onClose, onSaved }: { employee: EmployeeDetail; onClose: () => void; onSaved: (e: EmployeeDetail) => void }) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const form = useSubmit();
  const [values, setValues] = useState({
    payType: employee.payType ?? "SALARY",
    payRate: employee.payRate ? String(employee.payRate) : "",
    payFrequency: employee.payFrequency ?? "BIWEEKLY",
    effectiveDate: today(),
    reason: "",
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const saved = await form.submit(() => api.hr.changePay(employee.id, values));
    if (saved) onSaved(saved);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("changePayTitle", { name: employee.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="pay-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      <form id="pay-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field htmlFor="pay-type" label={t("fields.payType")}>
            <Select id="pay-type" value={values.payType} onChange={(v) => setValues({ ...values, payType: v as typeof values.payType })}>
              {PAY_TYPES.map((v) => (
                <option key={v} value={v}>
                  {t(`payType.${v}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field htmlFor="pay-rate" label={values.payType === "HOURLY" ? t("fields.hourlyRate") : t("fields.annualSalary")} error={form.errorFor("payRate")}>
            <Input id="pay-rate" type="number" min={0} step="0.01" value={values.payRate} onChange={(e) => setValues({ ...values, payRate: e.target.value })} invalid={!!form.errorFor("payRate")} />
          </Field>
          <Field htmlFor="pay-frequency" label={t("fields.payFrequency")}>
            <Select id="pay-frequency" value={values.payFrequency} onChange={(v) => setValues({ ...values, payFrequency: v as typeof values.payFrequency })}>
              {PAY_FREQUENCIES.map((v) => (
                <option key={v} value={v}>
                  {t(`payFrequency.${v}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field htmlFor="pay-date" label={t("effectiveDate")} error={form.errorFor("effectiveDate")}>
            <DateInput id="pay-date" value={values.effectiveDate} onChange={(v) => setValues({ ...values, effectiveDate: v })} invalid={!!form.errorFor("effectiveDate")} />
          </Field>
        </div>
        <Field htmlFor="pay-reason" label={t("reasonLabel")} optionalLabel={tc("optional")} hint={t("payReasonHint")} error={form.errorFor("reason")}>
          <Input id="pay-reason" value={values.reason} maxLength={1000} onChange={(e) => setValues({ ...values, reason: e.target.value })} />
        </Field>
        <p className="field-hint">{t("payChangeNotice")}</p>
      </form>
    </Modal>
  );
}

/** How the employee is paid and their W-4 inputs (Payroll access). The bank account shows its last 4 digits only. */
export function PayDetailsCard({ employee, canEdit }: { employee: EmployeeDetail; canEdit: boolean }) {
  const t = useTranslations("hr");
  const money = useMoney();
  const details = useLoad(() => api.hr.payDetails(employee.id), [employee.id]);
  const reveal = useSubmit();
  const [bank, setBank] = useState<BankAccount | null>(null);
  const [editing, setEditing] = useState(false);
  const us = employee.taxCountry === "US";

  async function show() {
    const account = await reveal.submit(() => api.hr.revealBank(employee.id));
    if (account) setBank(account);
  }

  return (
    <Section
      title={t("payDetails.title")}
      actions={
        canEdit && (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing(true)}>
            <Icon name="pencil" className="h-4 w-4" />
            {t("edit")}
          </button>
        )
      }
    >
      {details.error ? (
        <ErrorNotice message={details.error.message} onRetry={details.reload} />
      ) : !details.data ? (
        <LoadingRows rows={3} />
      ) : (
        <>
          <DetailList
            items={[
              { label: t("payDetails.method"), value: t(`paymentMethod.${details.data.paymentMethod}`) },
              {
                label: t("payDetails.bank"),
                value: details.data.bankLast4 ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <span>
                      {[details.data.bankName, details.data.bankAccountType ? t(`bankAccountType.${details.data.bankAccountType}`) : null].filter(Boolean).join(" · ")}
                      {" ··· "}
                      {details.data.bankLast4}
                    </span>
                    {canEdit && !bank && (
                      <button type="button" className="text-xs font-semibold text-brand-text hover:underline" disabled={reveal.pending} onClick={() => void show()}>
                        {t("payDetails.show")}
                      </button>
                    )}
                  </span>
                ) : (
                  t("payDetails.noBank")
                ),
              },
              ...(us
                ? [
                    { label: t("payDetails.filingStatus"), value: details.data.exempt ? t("payDetails.exempt") : t(`filingStatus.${details.data.filingStatus}`) },
                    { label: t("payDetails.multipleJobs"), value: details.data.multipleJobs ? t("yes") : t("no") },
                    { label: t("payDetails.dependents"), value: money(details.data.dependentsAmount) },
                    { label: t("payDetails.otherIncome"), value: money(details.data.otherIncome) },
                    { label: t("payDetails.deductions"), value: money(details.data.deductionsAmount) },
                    { label: t("payDetails.extraWithholding"), value: money(details.data.extraWithholding) },
                  ]
                : []),
              ...(us
                ? [{ label: t("payDetails.regionFilingStatus"), value: details.data.regionFilingStatus ? t(`filingStatus.${details.data.regionFilingStatus}`) : t("payDetails.sameAsFederal") }]
                : []),
              { label: t("payDetails.regionAllowances"), value: String(details.data.regionAllowances) },
              ...(details.data.regionDeductionAllowances ? [{ label: t("payDetails.regionDeductionAllowances"), value: String(details.data.regionDeductionAllowances) }] : []),
              { label: t("payDetails.regionExtra"), value: money(details.data.regionExtra) },
            ]}
          />
          {reveal.formError && <p className="field-error mt-2">{reveal.formError}</p>}
          {bank && (
            <div className="mt-4 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
              <p className="font-semibold">{bank.accountHolder}</p>
              <p className="tabular-nums">
                {t("payDetails.routing")}: {bank.routingNumber}
              </p>
              <p className="tabular-nums">
                {t("payDetails.account")}: {bank.accountNumber}
              </p>
              <button type="button" className="mt-2 text-xs font-semibold text-brand-text hover:underline" onClick={() => setBank(null)}>
                {t("payDetails.hide")}
              </button>
              <p className="mt-1 text-xs text-text-muted">{t("payDetails.recorded")}</p>
            </div>
          )}
          <p className="field-hint mt-4">{t("payDetails.hint")}</p>
        </>
      )}
      {editing && details.data && (
        <PayDetailsDialog
          employee={employee}
          details={details.data}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setBank(null);
            void details.reload();
          }}
        />
      )}
    </Section>
  );
}

function PayDetailsDialog({ employee, details, onClose, onSaved }: { employee: EmployeeDetail; details: PayDetails; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const form = useSubmit();
  const us = employee.taxCountry === "US";
  const [values, setValues] = useState({
    paymentMethod: details.paymentMethod,
    bankName: details.bankName ?? "",
    bankAccountType: details.bankAccountType ?? "",
    filingStatus: details.filingStatus,
    multipleJobs: details.multipleJobs,
    exempt: details.exempt,
    dependentsAmount: String(details.dependentsAmount),
    otherIncome: String(details.otherIncome),
    deductionsAmount: String(details.deductionsAmount),
    extraWithholding: String(details.extraWithholding),
    regionAllowances: String(details.regionAllowances),
    regionExtra: String(details.regionExtra),
    regionFilingStatus: details.regionFilingStatus ?? "",
    regionDeductionAllowances: String(details.regionDeductionAllowances),
  });
  /** keep: leave the saved account; new: type a new one; remove: delete it. */
  const [bankMode, setBankMode] = useState<"keep" | "new" | "remove">(details.bankLast4 ? "keep" : "new");
  const [bank, setBank] = useState({ accountHolder: employee.name, routingNumber: "", accountNumber: "" });
  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => setValues((v) => ({ ...v, [key]: value }));
  const deposit = values.paymentMethod === "DIRECT_DEPOSIT";

  async function submit(event: FormEvent) {
    event.preventDefault();
    const typed = bank.routingNumber.trim() !== "" || bank.accountNumber.trim() !== "";
    const input: PayDetailsInput = {
      ...values,
      regionAllowances: Number(values.regionAllowances),
      regionDeductionAllowances: Number(values.regionDeductionAllowances),
      regionFilingStatus: (values.regionFilingStatus || null) as PayDetailsInput["regionFilingStatus"],
      bankAccountType: (values.bankAccountType || null) as PayDetailsInput["bankAccountType"],
      bank: bankMode === "remove" ? null : bankMode === "new" && typed ? bank : undefined,
    };
    const saved = await form.submit(() => api.hr.updatePayDetails(employee.id, input));
    if (saved) onSaved();
  }

  const amount = (key: "dependentsAmount" | "otherIncome" | "deductionsAmount" | "extraWithholding" | "regionExtra", label: string, hint?: string) => (
    <Field htmlFor={`pd-${key}`} label={label} hint={hint} error={form.errorFor(key)}>
      <Input id={`pd-${key}`} type="number" min={0} step="0.01" value={values[key]} onChange={(e) => set(key, e.target.value)} invalid={!!form.errorFor(key)} />
    </Field>
  );

  return (
    <Modal
      open
      onClose={onClose}
      wide
      title={t("payDetails.editTitle", { name: employee.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="pay-details-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      <form id="pay-details-form" onSubmit={submit} className="flex flex-col gap-5" noValidate autoComplete="off">
        <FormError message={form.formError} />
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 text-sm font-semibold">{t("payDetails.howPaid")}</legend>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field htmlFor="pd-method" label={t("payDetails.method")}>
              <Select id="pd-method" value={values.paymentMethod} onChange={(v) => set("paymentMethod", v as typeof values.paymentMethod)}>
                {PAYMENT_METHODS_HR.map((v) => (
                  <option key={v} value={v}>
                    {t(`paymentMethod.${v}`)}
                  </option>
                ))}
              </Select>
            </Field>
            {deposit && (
              <>
                <Field htmlFor="pd-bank-name" label={t("payDetails.bankName")} error={form.errorFor("bankName")}>
                  <Input id="pd-bank-name" value={values.bankName} maxLength={120} onChange={(e) => set("bankName", e.target.value)} />
                </Field>
                <Field htmlFor="pd-bank-type" label={t("payDetails.accountType")}>
                  <Select id="pd-bank-type" value={values.bankAccountType} onChange={(v) => set("bankAccountType", v as typeof values.bankAccountType)}>
                    <option value="">{t("none")}</option>
                    {BANK_ACCOUNT_TYPES.map((v) => (
                      <option key={v} value={v}>
                        {t(`bankAccountType.${v}`)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </>
            )}
          </div>
          {details.bankLast4 && (
            <Field htmlFor="pd-bank-mode" label={t("payDetails.bankAccount")}>
              <Select id="pd-bank-mode" value={bankMode} onChange={(v) => setBankMode(v as typeof bankMode)}>
                <option value="keep">{t("payDetails.keepBank", { last4: details.bankLast4 })}</option>
                <option value="new">{t("payDetails.newBank")}</option>
                <option value="remove">{t("payDetails.removeBank")}</option>
              </Select>
            </Field>
          )}
          {bankMode === "new" && (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field htmlFor="pd-holder" label={t("payDetails.holder")} error={form.errorFor("bank.accountHolder")}>
                <Input id="pd-holder" value={bank.accountHolder} maxLength={120} onChange={(e) => setBank({ ...bank, accountHolder: e.target.value })} />
              </Field>
              <Field htmlFor="pd-routing" label={us ? t("payDetails.routing") : t("payDetails.bankCode")} error={form.errorFor("bank.routingNumber")}>
                <Input id="pd-routing" inputMode={us ? "numeric" : "text"} value={bank.routingNumber} maxLength={40} onChange={(e) => setBank({ ...bank, routingNumber: e.target.value })} invalid={!!form.errorFor("bank.routingNumber")} />
              </Field>
              <Field htmlFor="pd-account" label={us ? t("payDetails.account") : t("payDetails.iban")} error={form.errorFor("bank.accountNumber")}>
                <Input id="pd-account" value={bank.accountNumber} maxLength={40} onChange={(e) => setBank({ ...bank, accountNumber: e.target.value })} invalid={!!form.errorFor("bank.accountNumber")} />
              </Field>
            </div>
          )}
        </fieldset>
        {us && (
          <fieldset className="flex flex-col gap-4">
            <legend className="mb-2 text-sm font-semibold">{t("payDetails.w4")}</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field htmlFor="pd-filing" label={t("payDetails.filingStatus")}>
                <Select id="pd-filing" value={values.filingStatus} onChange={(v) => set("filingStatus", v as typeof values.filingStatus)}>
                  {FILING_STATUSES.map((v) => (
                    <option key={v} value={v}>
                      {t(`filingStatus.${v}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="flex flex-col justify-end gap-2 pb-1">
                <label className="checkbox-row">
                  <input type="checkbox" checked={values.multipleJobs} onChange={(e) => set("multipleJobs", e.target.checked)} />
                  {t("payDetails.multipleJobs")}
                </label>
                <label className="checkbox-row">
                  <input type="checkbox" checked={values.exempt} onChange={(e) => set("exempt", e.target.checked)} />
                  {t("payDetails.exemptLabel")}
                </label>
              </div>
              {amount("dependentsAmount", t("payDetails.dependents"), t("payDetails.dependentsHint"))}
              {amount("otherIncome", t("payDetails.otherIncome"), t("payDetails.otherIncomeHint"))}
              {amount("deductionsAmount", t("payDetails.deductions"), t("payDetails.deductionsHint"))}
              {amount("extraWithholding", t("payDetails.extraWithholding"), t("payDetails.extraHint"))}
            </div>
          </fieldset>
        )}
        <fieldset className="flex flex-col gap-4">
          <legend className="mb-2 text-sm font-semibold">{us ? t("payDetails.stateTitle") : t("payDetails.countryTitle")}</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field htmlFor="pd-allowances" label={t("payDetails.regionAllowances")} error={form.errorFor("regionAllowances")}>
              <Input id="pd-allowances" type="number" min={0} max={99} value={values.regionAllowances} onChange={(e) => set("regionAllowances", e.target.value)} />
            </Field>
            {amount("regionExtra", t("payDetails.regionExtra"))}
            {us && (
              <Field htmlFor="pd-region-status" label={t("payDetails.regionFilingStatus")} hint={t("payDetails.regionFilingStatusHint")}>
                <Select id="pd-region-status" value={values.regionFilingStatus} onChange={(v) => set("regionFilingStatus", v as typeof values.regionFilingStatus)}>
                  <option value="">{t("payDetails.sameAsFederal")}</option>
                  {FILING_STATUSES.map((f) => (
                    <option key={f} value={f}>
                      {t(`filingStatus.${f}`)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {us && (
              <Field htmlFor="pd-region-deductions" label={t("payDetails.regionDeductionAllowances")} hint={t("payDetails.regionDeductionAllowancesHint")} error={form.errorFor("regionDeductionAllowances")}>
                <Input id="pd-region-deductions" type="number" min={0} max={99} value={values.regionDeductionAllowances} onChange={(e) => set("regionDeductionAllowances", e.target.value)} />
              </Field>
            )}
          </div>
        </fieldset>
        <p className="field-hint">{t("payDetails.encrypted")}</p>
      </form>
    </Modal>
  );
}

/** Everything that changed in the employee's employment, newest first. */
export function HistorySection({ employeeId, version }: { employeeId: string; version: number }) {
  const t = useTranslations("hr");
  const format = useFormat();
  const money = useMoney();
  const history = useLoad(() => api.hr.history(employeeId), [employeeId, version]);

  const value = (change: EmploymentChange, raw: string | null) => {
    if (raw === null || raw === "") return "—";
    switch (change.field) {
      case "employmentType":
      case "workArrangement":
      case "status":
      case "payType":
      case "payFrequency":
        return t(`${change.field}.${raw}` as "status.ACTIVE");
      case "overtimeExempt":
        return raw === "YES" ? t("overtimeExempt") : t("overtimePaid");
      case "payRate":
        return money(Number(raw));
      case "startDate":
      case "endDate":
        return format.date(raw);
      default:
        return raw;
    }
  };

  const line = (event: EmploymentEvent, change: EmploymentChange) =>
    event.kind === "HIRED" || change.from === null ? (
      <>
        <span className="text-text-muted">{t(`historyField.${change.field}` as "historyField.status")}:</span> {value(change, change.to)}
      </>
    ) : (
      <>
        <span className="text-text-muted">{t(`historyField.${change.field}` as "historyField.status")}:</span> {value(change, change.from)} → <span className="font-semibold">{value(change, change.to)}</span>
      </>
    );

  return (
    <Section title={t("history.title")}>
      {history.error ? (
        <ErrorNotice message={history.error.message} onRetry={history.reload} />
      ) : !history.data ? (
        <LoadingRows rows={3} />
      ) : history.data.length === 0 ? (
        <p className="text-sm text-text-muted">{t("history.empty")}</p>
      ) : (
        <ol className="relative flex flex-col gap-5 border-l pl-5">
          {history.data.map((event) => (
            <li key={event.id} className="relative">
              <span className="absolute -left-[1.6rem] top-1 h-2.5 w-2.5 rounded-full bg-brand" aria-hidden="true" />
              <p className="text-sm font-semibold">
                {t(`history.kind.${event.kind}`)} · <span className="font-normal text-text-muted">{t("history.effective", { date: format.date(event.effectiveDate) })}</span>
              </p>
              <ul className="mt-1 flex flex-col gap-0.5 text-sm">
                {event.changes.map((change, i) => (
                  <li key={i}>{line(event, change)}</li>
                ))}
              </ul>
              {event.reason && <p className="mt-1 text-sm italic text-text-muted">“{event.reason}”</p>}
              <p className="mt-1 text-xs text-text-faint">{t("history.by", { name: event.createdBy ?? t("history.system"), date: format.dateTime(event.createdAt) })}</p>
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}
