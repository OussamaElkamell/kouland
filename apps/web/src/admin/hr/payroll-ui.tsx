"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import {
  DEDUCTION_CATEGORIES,
  EARNING_CATEGORIES,
  TAX_CODES,
  type EmployeePayItem,
  type PayItemType,
  type PayRunDetail,
  type PayRunSummary,
  type Payslip,
  type PayslipLine,
  type Ytd,
} from "@kouland/contracts";
import { Field, Icon, Input, Textarea } from "@kouland/ui";
import { DateInput } from "@/components/date-input";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { Badge, ConfirmDialog, ErrorNotice, FormError, LoadingRows, Modal, Select, type Tone } from "@/admin/ui";
import { api } from "@/lib/api";
import { Section, useMoney } from "./hr-ui";

export const PAY_RUN_TONE: Record<PayRunSummary["status"], Tone> = { DRAFT: "warning", APPROVED: "info", FINALIZED: "success" };

export function PayRunStatusBadge({ run }: { run: Pick<PayRunSummary, "status" | "kind"> }) {
  const t = useTranslations("payroll");
  return (
    <span className="inline-flex flex-wrap gap-1.5">
      <Badge tone={PAY_RUN_TONE[run.status]}>{t(`status.${run.status}`)}</Badge>
      {run.kind === "CORRECTION" && <Badge tone="brand">{t("correction")}</Badge>}
    </span>
  );
}

const isTaxCode = (code: string): code is (typeof TAX_CODES)[number] => (TAX_CODES as readonly string[]).includes(code);
const isCategory = (code: string) => (EARNING_CATEGORIES as readonly string[]).includes(code) || (DEDUCTION_CATEGORIES as readonly string[]).includes(code);

/** The name of a line: its own wording, else its category's or tax's translated name. */
export function useLineName() {
  const t = useTranslations("payroll");
  return (line: Pick<PayslipLine, "kind" | "category" | "label">) => {
    if (line.kind === "EARNING" && line.category === "OVERTIME" && line.label === "×2") return t("doubleTime");
    if (line.label) return line.label;
    if (!line.category) return t("other");
    if (isTaxCode(line.category)) return t(`tax.${line.category}`);
    if (isCategory(line.category)) return t(`${line.kind === "DEDUCTION" ? "deduction" : "earning"}.${line.category}` as "earning.OTHER");
    return line.category;
  };
}

/** The name of a pay item type. */
export function useTypeName() {
  const t = useTranslations("payroll");
  return (type: Pick<PayItemType, "kind" | "category" | "name">) => type.name ?? t(`${type.kind === "DEDUCTION" ? "deduction" : "earning"}.${type.category}` as "earning.OTHER");
}

/** Year-to-date figures per line, grouped like a payslip. */
export function YtdTable({ ytd, currency = "USD" }: { ytd: Ytd; currency?: string }) {
  const t = useTranslations("payroll");
  const money = useMoney();
  const name = useLineName();
  const groups: { kind: PayslipLine["kind"]; title: string; total: number }[] = [
    { kind: "EARNING", title: t("earnings"), total: ytd.gross },
    { kind: "TAX", title: t("taxes"), total: ytd.taxes },
    { kind: "DEDUCTION", title: t("deductions"), total: ytd.deductions },
    { kind: "EMPLOYER", title: t("employerTaxes"), total: ytd.employerTaxes },
  ];
  return (
    <div className="grid gap-6 sm:grid-cols-2">
      {groups.map((g) => {
        const lines = ytd.lines.filter((l) => l.kind === g.kind);
        return (
          <div key={g.kind}>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-faint">{g.title}</h3>
            <table className="w-full text-sm">
              <tbody className="divide-y">
                {lines.map((l, i) => (
                  <tr key={i}>
                    <td className="py-1.5">{name(l)}</td>
                    <td className="py-1.5 text-right tabular-nums">{money(l.amount, currency)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td className="py-1.5">{t("total")}</td>
                  <td className="py-1.5 text-right tabular-nums">{money(g.total, currency)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        );
      })}
      <p className="flex items-center justify-between rounded-xl bg-surface-2 px-4 py-3 font-semibold sm:col-span-2">
        <span>{t("netPay")}</span>
        <span className="tabular-nums">{money(ytd.net, currency)}</span>
      </p>
    </div>
  );
}

// ---- Payslip editor ----

type EditLine = { kind: "EARNING" | "DEDUCTION"; typeId: string; category: string; label: string; amount: string; hours: number | null; percent: number | null; recurringId: string | null; expenseId: string | null; auto: boolean; original: number };

/**
 * One payslip of a draft run: earnings and deductions (by type), the hours of hourly staff, and the taxes. Taxes are
 * calculated by the CRM when saving; a tax can be fixed by hand, and cleared to be calculated again.
 */
export function PayslipEditor({ payslip, correction, onClose, onSaved }: { payslip: Payslip; correction: boolean; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("payroll");
  const th = useTranslations("hr");
  const tc = useTranslations("common");
  const money = useMoney();
  const name = useLineName();
  const typeName = useTypeName();
  const types = useLoad(() => api.hr.payItemTypes(), []);
  const hourly = payslip.payType === "HOURLY" && !correction;
  const [hours, setHours] = useState(payslip.hours === null ? "" : String(payslip.hours));
  const [lines, setLines] = useState<EditLine[]>(
    payslip.lines
      .filter((l): l is PayslipLine & { kind: "EARNING" | "DEDUCTION" } => l.kind === "EARNING" || l.kind === "DEDUCTION")
      .map((l) => ({ kind: l.kind, typeId: l.typeId ?? "", category: l.category ?? "OTHER", label: l.label ?? "", amount: String(l.amount), hours: l.hours, percent: l.percent, recurringId: l.recurringId, expenseId: l.expenseId, auto: l.auto, original: l.amount })),
  );
  const taxes = payslip.lines.filter((l) => l.kind === "TAX" || l.kind === "EMPLOYER");
  const [overrides, setOverrides] = useState<Record<string, string>>(Object.fromEntries(taxes.filter((l) => !l.auto && l.category).map((l) => [l.category!, String(l.amount)])));
  const form = useSubmit();

  const num = (v: string) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const isRegular = (l: EditLine) => hourly && l.kind === "EARNING" && l.category === "REGULAR" && l.recurringId === null;
  const shown = lines.map((l) => (isRegular(l) ? { ...l, amount: String(Math.round(num(hours) * payslip.payRate * 100) / 100) } : l));
  const gross = shown.filter((l) => l.kind === "EARNING").reduce((s, l) => s + num(l.amount), 0);
  const deductions = shown.filter((l) => l.kind === "DEDUCTION").reduce((s, l) => s + num(l.amount), 0);

  const update = (index: number, next: Partial<EditLine>) => setLines((all) => all.map((l, i) => (i === index ? { ...l, ...next } : l)));
  const add = (kind: EditLine["kind"]) => {
    const first = types.data?.find((x) => x.kind === kind && x.isActive);
    setLines((all) => [...all, { kind, typeId: first?.id ?? "", category: first?.category ?? "OTHER", label: "", amount: "", hours: null, percent: null, recurringId: null, expenseId: null, auto: false, original: 0 }]);
  };
  const remove = (index: number) => setLines((all) => all.filter((_, i) => i !== index));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const done = await form.submit(() =>
      api.hr.updatePayslip(payslip.id, {
        hours: hourly && hours !== "" ? Number(hours) : null,
        lines: shown.map((l) => ({
          kind: l.kind,
          category: l.category,
          label: l.label || null,
          amount: l.amount || "0",
          typeId: l.typeId || null,
          hours: l.hours,
          percent: l.percent,
          recurringId: l.recurringId,
          expenseId: l.expenseId,
          auto: l.auto && num(l.amount) === l.original,
        })),
        taxOverrides: Object.fromEntries(Object.entries(overrides).map(([code, v]) => [code, v.trim() === "" ? null : v])),
      }),
    );
    if (done) onSaved();
  }

  const block = (kind: EditLine["kind"]) => (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold">{kind === "EARNING" ? t("earnings") : t("deductions")}</h3>
        <button type="button" className="text-xs font-semibold text-brand-text hover:underline" onClick={() => add(kind)}>
          {kind === "EARNING" ? th("addEarning") : th("addDeduction")}
        </button>
      </div>
      <ul className="flex flex-col gap-2">
        {shown.map((l, i) =>
          l.kind !== kind ? null : (
            <li key={i} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <label htmlFor={`line-type-${i}`} className="sr-only">
                {t("type")}
              </label>
              {l.typeId || !l.category ? (
                <Select
                  id={`line-type-${i}`}
                  className="!w-48"
                  value={l.typeId}
                  onChange={(v) => {
                    const type = types.data?.find((x) => x.id === v);
                    update(i, { typeId: v, category: type?.category ?? l.category, recurringId: null, percent: null });
                  }}
                >
                  {(types.data ?? [])
                    .filter((x) => x.kind === kind && (x.isActive || x.id === l.typeId))
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {typeName(x)}
                      </option>
                    ))}
                </Select>
              ) : (
                <span className="w-48 shrink-0 truncate text-sm">{name({ kind, category: l.category, label: null })}</span>
              )}
              <label htmlFor={`line-label-${i}`} className="sr-only">
                {th("lineLabel")}
              </label>
              <Input id={`line-label-${i}`} value={l.label} maxLength={80} placeholder={t("labelPlaceholder")} onChange={(e) => update(i, { label: e.target.value })} />
              <label htmlFor={`line-amount-${i}`} className="sr-only">
                {th("amount")}
              </label>
              <Input
                id={`line-amount-${i}`}
                type="number"
                min={correction ? undefined : 0}
                step={0.01}
                className="!w-32 text-right"
                value={l.amount}
                disabled={isRegular(l)}
                onChange={(e) => update(i, { amount: e.target.value, percent: null })}
              />
              <span className="w-16 shrink-0 text-xs text-text-muted">{l.percent !== null ? `${l.percent} %` : l.recurringId ? t("recurringShort") : ""}</span>
              <button type="button" className="btn btn-ghost btn-sm !px-2" aria-label={th("removeLine")} onClick={() => remove(i)}>
                <Icon name="close" className="h-4 w-4" />
              </button>
            </li>
          ),
        )}
      </ul>
    </div>
  );

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={th("editPayslip", { name: payslip.employee.name })}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="payslip-form" className="btn btn-primary" disabled={form.pending || !types.data}>
            {form.pending ? tc("saving") : t("saveAndCalculate")}
          </button>
        </>
      }
    >
      {types.error ? (
        <ErrorNotice message={types.error.message} onRetry={types.reload} />
      ) : !types.data ? (
        <LoadingRows rows={4} />
      ) : (
        <form id="payslip-form" onSubmit={submit} className="flex flex-col gap-5" noValidate>
          <FormError message={form.errorFor("lines") ?? form.formError} />
          {correction && <p className="rounded-lg bg-info/10 px-4 py-3 text-sm">{t("correctionEditHint")}</p>}
          {hourly && (
            <Field htmlFor="payslip-hours" label={th("hoursWorked")} hint={th("hoursHint", { rate: money(payslip.payRate) })} error={form.errorFor("hours")}>
              <Input id="payslip-hours" type="number" min={0} step={0.25} className="!w-40" value={hours} onChange={(e) => setHours(e.target.value)} />
            </Field>
          )}
          {block("EARNING")}
          {block("DEDUCTION")}
          <div>
            <h3 className="mb-1 text-sm font-semibold">{t("taxes")}</h3>
            <p className="field-hint mb-2">{t("overrideHint")}</p>
            {taxes.length === 0 ? (
              <p className="text-sm text-text-muted">{t("noTaxesYet")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {taxes.map((l) => (
                  <li key={l.category} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 text-sm">
                      {name(l)}
                      {l.kind === "EMPLOYER" && <span className="ml-2 text-xs text-text-faint">{t("employerShort")}</span>}
                    </span>
                    <span className="w-28 text-right text-sm tabular-nums text-text-muted">{money(l.amount)}</span>
                    <label htmlFor={`tax-${l.category}`} className="sr-only">
                      {t("overrideFor", { name: name(l) })}
                    </label>
                    <Input
                      id={`tax-${l.category}`}
                      type="number"
                      step={0.01}
                      className="!w-32 text-right"
                      placeholder={t("calculated")}
                      value={overrides[l.category!] ?? ""}
                      onChange={(e) => setOverrides({ ...overrides, [l.category!]: e.target.value })}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
          <dl className="grid grid-cols-3 gap-3 rounded-xl bg-surface-2 p-4 text-sm">
            <div>
              <dt className="text-xs text-text-muted">{th("gross")}</dt>
              <dd className="font-semibold tabular-nums">{money(gross)}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">{t("deductions")}</dt>
              <dd className="font-semibold tabular-nums">{money(deductions)}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">{t("taxesAfterSave")}</dt>
              <dd className="font-semibold tabular-nums">{money(payslip.taxes)}</dd>
            </div>
          </dl>
        </form>
      )}
    </Modal>
  );
}

// ---- Run actions ----

/** Sends an approved run back to draft, with the reason. */
export function ReturnDialog({ run, onClose, onDone }: { run: PayRunDetail; onClose: () => void; onDone: (next: PayRunDetail) => void }) {
  const t = useTranslations("payroll");
  const tc = useTranslations("common");
  const [reason, setReason] = useState("");
  const form = useSubmit();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const next = await form.submit(() => api.hr.returnPayRun(run.id, reason));
    if (next) onDone(next);
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("returnTitle")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="return-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("working") : t("return")}
          </button>
        </>
      }
    >
      <form id="return-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <p className="text-sm text-text-muted">{t("returnBody")}</p>
        <Field htmlFor="return-reason" label={t("returnReason")} error={form.errorFor("reason")}>
          <Textarea id="return-reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

/** Makes a correction run for some employees of a finalized run. */
export function CorrectionDialog({ run, onClose, onDone }: { run: PayRunDetail; onClose: () => void; onDone: (next: PayRunDetail) => void }) {
  const t = useTranslations("payroll");
  const tc = useTranslations("common");
  const [chosen, setChosen] = useState<string[]>([]);
  const [payDate, setPayDate] = useState("");
  const [notes, setNotes] = useState("");
  const form = useSubmit();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const next = await form.submit(() => api.hr.correctPayRun(run.id, { employeeIds: chosen, payDate, notes }));
    if (next) onDone(next);
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={t("correctTitle")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="correct-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("working") : t("correctCreate")}
          </button>
        </>
      }
    >
      <form id="correct-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.errorFor("status") ?? form.formError} />
        <p className="text-sm text-text-muted">{t("correctBody")}</p>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">{t("correctWho")}</legend>
          <div className="flex max-h-56 flex-col gap-2 overflow-y-auto">
            {run.payslips.map((p) => (
              <label key={p.employee.id} className="checkbox-row">
                <input type="checkbox" checked={chosen.includes(p.employee.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, p.employee.id] : chosen.filter((x) => x !== p.employee.id))} />
                {p.employee.name}
              </label>
            ))}
          </div>
          {form.errorFor("employeeIds") && <p className="field-error mt-1">{form.errorFor("employeeIds")}</p>}
        </fieldset>
        <Field htmlFor="correct-date" label={t("payDate")} error={form.errorFor("payDate")}>
          <DateInput id="correct-date" value={payDate} onChange={setPayDate} invalid={!!form.errorFor("payDate")} />
        </Field>
        <Field htmlFor="correct-notes" label={t("notes")} optionalLabel={tc("optional")}>
          <Textarea id="correct-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

// ---- Employee page: recurring items and year to date ----

export function EmployeePayItems({ employeeId, canEdit }: { employeeId: string; canEdit: boolean }) {
  const t = useTranslations("payroll");
  const th = useTranslations("hr");
  const format = useFormat();
  const money = useMoney();
  const typeName = useTypeName();
  const items = useLoad(() => api.hr.employeePayItems(employeeId), [employeeId]);
  const removal = useSubmit();
  const [editing, setEditing] = useState<EmployeePayItem | "new" | null>(null);
  const [deleting, setDeleting] = useState<EmployeePayItem | null>(null);
  const add = canEdit && (
    <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing("new")}>
      <Icon name="plus" className="h-4 w-4" />
      {t("items.add")}
    </button>
  );
  return (
    <Section title={t("items.title")} actions={add}>
      {items.error ? (
        <ErrorNotice message={items.error.message} onRetry={items.reload} />
      ) : !items.data ? (
        <LoadingRows rows={2} />
      ) : items.data.length === 0 ? (
        <p className="text-sm text-text-muted">{t("items.empty")}</p>
      ) : (
        <ul className="divide-y">
          {items.data.map((item) => (
            <li key={item.id} className={`flex flex-wrap items-center gap-3 py-3 ${item.isActive ? "" : "opacity-60"}`}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {typeName(item.type)}
                  <Badge tone={item.type.kind === "EARNING" ? "success" : "neutral"}>{t(`kind.${item.type.kind}`)}</Badge>
                  {!item.isActive && <Badge>{th("inactive")}</Badge>}
                </p>
                <p className="text-xs text-text-muted">
                  {[
                    item.amount !== null ? t("items.eachPeriod", { amount: money(item.amount) }) : t("items.percentOf", { percent: item.percent ?? 0 }),
                    item.startDate || item.endDate ? `${item.startDate ? format.date(item.startDate) : "…"} – ${item.endDate ? format.date(item.endDate) : "…"}` : null,
                    item.totalLimit !== null ? t("items.limitProgress", { done: money(item.totalSoFar), total: money(item.totalLimit) }) : null,
                    item.note,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {canEdit && (
                <span className="flex gap-1">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(item)}>
                    <Icon name="pencil" className="h-4 w-4" />
                    {th("edit")}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm !px-2 text-error" aria-label={th("delete")} onClick={() => setDeleting(item)}>
                    <Icon name="trash" className="h-4 w-4" />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="field-hint mt-2">{t("items.hint")}</p>
      {editing && (
        <PayItemDialog
          employeeId={employeeId}
          item={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void items.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t("items.deleteTitle")}
        body={t("items.deleteBody")}
        confirmLabel={th("delete")}
        pending={removal.pending}
        error={removal.formError}
        onConfirm={() =>
          void removal
            .submit(async () => {
              await api.hr.removeEmployeePayItem(deleting!.id);
              return true;
            })
            .then((ok) => {
              if (!ok) return;
              setDeleting(null);
              void items.reload();
            })
        }
        onClose={() => setDeleting(null)}
      />
    </Section>
  );
}

function PayItemDialog({ employeeId, item, onClose, onSaved }: { employeeId: string; item: EmployeePayItem | null; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("payroll");
  const tc = useTranslations("common");
  const typeName = useTypeName();
  const types = useLoad(() => api.hr.payItemTypes(), []);
  const form = useSubmit();
  const [v, setV] = useState({
    typeId: item?.type.id ?? "",
    mode: item?.percent !== null && item?.percent !== undefined ? "percent" : "amount",
    value: String(item?.amount ?? item?.percent ?? ""),
    startDate: item?.startDate ?? "",
    endDate: item?.endDate ?? "",
    totalLimit: item?.totalLimit === null || item?.totalLimit === undefined ? "" : String(item.totalLimit),
    note: item?.note ?? "",
    isActive: item?.isActive ?? true,
  });
  const typeId = v.typeId || types.data?.find((x) => x.isActive)?.id || "";
  const err = (f: string) => form.errorFor(f) ?? undefined;
  async function submit(event: FormEvent) {
    event.preventDefault();
    const input = {
      typeId,
      amount: v.mode === "amount" ? v.value : null,
      percent: v.mode === "percent" ? (v.value === "" ? ("" as const) : Number(v.value)) : null,
      startDate: v.startDate || null,
      endDate: v.endDate || null,
      totalLimit: v.totalLimit || null,
      note: v.note,
      isActive: v.isActive,
    };
    const saved = await form.submit(() => (item ? api.hr.updateEmployeePayItem(item.id, input) : api.hr.createEmployeePayItem(employeeId, input)));
    if (saved) onSaved();
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={item ? t("items.edit") : t("items.add")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="pay-item-form" className="btn btn-primary" disabled={form.pending || !types.data}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      {!types.data ? (
        <LoadingRows rows={3} />
      ) : (
        <form id="pay-item-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <FormError message={form.formError} />
          <Field htmlFor="item-type" label={t("type")} error={err("typeId")}>
            <Select id="item-type" value={typeId} onChange={(id) => setV({ ...v, typeId: id })}>
              {(["EARNING", "DEDUCTION"] as const).map((kind) => (
                <optgroup key={kind} label={t(`kind.${kind}`)}>
                  {types.data!
                    .filter((x) => x.kind === kind && (x.isActive || x.id === typeId))
                    .map((x) => (
                      <option key={x.id} value={x.id}>
                        {typeName(x)}
                      </option>
                    ))}
                </optgroup>
              ))}
            </Select>
          </Field>
          <fieldset className="flex flex-wrap gap-4">
            <legend className="sr-only">{t("items.howMuch")}</legend>
            <label className="checkbox-row">
              <input type="radio" name="item-mode" checked={v.mode === "amount"} onChange={() => setV({ ...v, mode: "amount" })} />
              {t("items.fixed")}
            </label>
            <label className="checkbox-row">
              <input type="radio" name="item-mode" checked={v.mode === "percent"} onChange={() => setV({ ...v, mode: "percent" })} />
              {t("items.percent")}
            </label>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field htmlFor="item-value" label={v.mode === "amount" ? t("items.amountLabel") : t("items.percentLabel")} error={err("amount") ?? err("percent")}>
              <Input id="item-value" type="number" min={0} step={v.mode === "amount" ? 0.01 : 0.1} value={v.value} onChange={(e) => setV({ ...v, value: e.target.value })} invalid={!!(err("amount") ?? err("percent"))} />
            </Field>
            <Field htmlFor="item-limit" label={t("items.limit")} optionalLabel={tc("optional")} hint={t("items.limitHint")} error={err("totalLimit")}>
              <Input id="item-limit" type="number" min={0} step={0.01} value={v.totalLimit} onChange={(e) => setV({ ...v, totalLimit: e.target.value })} />
            </Field>
            <Field htmlFor="item-start" label={t("items.from")} optionalLabel={tc("optional")} error={err("startDate")}>
              <DateInput id="item-start" value={v.startDate} onChange={(d) => setV({ ...v, startDate: d })} />
            </Field>
            <Field htmlFor="item-end" label={t("items.until")} optionalLabel={tc("optional")} error={err("endDate")}>
              <DateInput id="item-end" value={v.endDate} onChange={(d) => setV({ ...v, endDate: d })} invalid={!!err("endDate")} />
            </Field>
          </div>
          <Field htmlFor="item-note" label={t("notes")} optionalLabel={tc("optional")}>
            <Input id="item-note" value={v.note} maxLength={200} onChange={(e) => setV({ ...v, note: e.target.value })} />
          </Field>
          <label className="checkbox-row">
            <input type="checkbox" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />
            {t("inUse")}
          </label>
        </form>
      )}
    </Modal>
  );
}

/** Year to date for one employee (HR) or the signed-in person (My HR), with a year picker. */
export function YtdSection({ employeeId, currency }: { employeeId: string | null; currency?: string }) {
  const t = useTranslations("payroll");
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const ytd = useLoad(() => (employeeId ? api.hr.employeeYtd(employeeId, year) : api.hr.myYtd(year)), [employeeId, year]);
  return (
    <Section
      title={t("ytdTitle")}
      actions={
        <Select id={`ytd-year-${employeeId ?? "me"}`} aria-label={t("year")} className="!w-28" value={String(year)} onChange={(v) => setYear(Number(v))}>
          {[thisYear + 1, thisYear, thisYear - 1, thisYear - 2].map((y) => (
            <option key={y} value={String(y)}>
              {y}
            </option>
          ))}
        </Select>
      }
    >
      {ytd.error ? (
        <ErrorNotice message={ytd.error.message} onRetry={ytd.reload} />
      ) : !ytd.data ? (
        <LoadingRows rows={3} />
      ) : ytd.data.gross === 0 && ytd.data.lines.length === 0 ? (
        <p className="text-sm text-text-muted">{t("ytdEmpty", { year })}</p>
      ) : (
        <YtdTable ytd={ytd.data} currency={currency} />
      )}
    </Section>
  );
}
