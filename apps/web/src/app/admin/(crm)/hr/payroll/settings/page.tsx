"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { DEDUCTION_CATEGORIES, EARNING_CATEGORIES, PRETAX_KINDS, TAX_RULE_KINDS, US_STATES, type PayItemType, type TaxRule, type TaxRuleKind } from "@kouland/contracts";
import { Field, Icon, Input } from "@kouland/ui";
import { Section, useCountries, useJurisdiction, useMoney } from "@/admin/hr/hr-ui";
import { useLineName, useTypeName } from "@/admin/hr/payroll-ui";
import { useLoad, useSubmit } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { Badge, ConfirmDialog, ErrorNotice, FormError, LoadingRows, Modal, PageHeader, Select } from "@/admin/ui";
import { api } from "@/lib/api";

/** Payroll settings: earning and deduction types, and tax rules. */
export default function PayrollSettingsPage() {
  const t = useTranslations("payroll");
  const th = useTranslations("hr");
  const { can } = useCan();
  if (!can("PAYROLL", "VIEW")) return <ErrorNotice message={th("noAccess")} />;
  return (
    <>
      <PageHeader back={{ href: "/admin/hr/payroll", label: th("tabs.payroll") }} title={t("settingsTitle")} subtitle={t("settingsSubtitle")} />
      <div className="flex flex-col gap-6">
        <PayItemTypes canEdit={can("PAYROLL", "EDIT")} canDelete={can("PAYROLL", "MANAGE")} />
        <TaxRules canEdit={can("PAYROLL", "MANAGE")} />
      </div>
    </>
  );
}

// ---- Earning and deduction types ----

function PayItemTypes({ canEdit, canDelete }: { canEdit: boolean; canDelete: boolean }) {
  const t = useTranslations("payroll");
  const th = useTranslations("hr");
  const typeName = useTypeName();
  const list = useLoad(() => api.hr.payItemTypes(), []);
  const removal = useSubmit();
  const [editing, setEditing] = useState<PayItemType | "EARNING" | "DEDUCTION" | null>(null);
  const [deleting, setDeleting] = useState<PayItemType | null>(null);

  const group = (kind: "EARNING" | "DEDUCTION") => (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold">{kind === "EARNING" ? t("earnings") : t("deductions")}</h3>
        {canEdit && (
          <button type="button" className="text-xs font-semibold text-brand-text hover:underline" onClick={() => setEditing(kind)}>
            {kind === "EARNING" ? t("types.addEarning") : t("types.addDeduction")}
          </button>
        )}
      </div>
      <ul className="divide-y rounded-xl border">
        {list.data!
          .filter((x) => x.kind === kind)
          .map((x) => (
            <li key={x.id} className={`flex flex-wrap items-center gap-2 px-4 py-2.5 ${x.isActive ? "" : "opacity-60"}`}>
              <span className="min-w-0 flex-1">
                <span className="font-medium">{typeName(x)}</span>
                <span className="block text-xs text-text-muted">
                  {kind === "EARNING" ? (x.taxable ? t("types.taxable") : t("types.notTaxable")) : t(`pretax.${x.pretax}`)}
                  {x.name ? ` · ${t(`${kind === "EARNING" ? "earning" : "deduction"}.${x.category}` as "earning.OTHER")}` : ""}
                </span>
              </span>
              {!x.isActive && <Badge>{th("inactive")}</Badge>}
              {canEdit && (
                <button type="button" className="btn btn-ghost btn-sm !px-2" aria-label={th("edit")} onClick={() => setEditing(x)}>
                  <Icon name="pencil" className="h-4 w-4" />
                </button>
              )}
              {canDelete && (
                <button type="button" className="btn btn-ghost btn-sm !px-2 text-error" aria-label={th("delete")} onClick={() => setDeleting(x)}>
                  <Icon name="trash" className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
      </ul>
    </div>
  );

  return (
    <Section title={t("types.title")}>
      <p className="-mt-2 mb-4 text-sm text-text-muted">{t("types.intro")}</p>
      {list.error ? (
        <ErrorNotice message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingRows rows={4} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          {group("EARNING")}
          {group("DEDUCTION")}
        </div>
      )}
      {editing && (
        <TypeDialog
          type={typeof editing === "string" ? null : editing}
          kind={typeof editing === "string" ? editing : editing.kind}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void list.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t("types.deleteTitle", { name: deleting ? typeName(deleting) : "" })}
        body={t("types.deleteBody")}
        confirmLabel={th("delete")}
        pending={removal.pending}
        error={removal.errorFor("id") ?? removal.formError}
        onConfirm={() =>
          void removal
            .submit(async () => {
              await api.hr.removePayItemType(deleting!.id);
              return true;
            })
            .then((ok) => {
              if (!ok) return;
              setDeleting(null);
              void list.reload();
            })
        }
        onClose={() => setDeleting(null)}
      />
    </Section>
  );
}

function TypeDialog({ type, kind, onClose, onSaved }: { type: PayItemType | null; kind: "EARNING" | "DEDUCTION"; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("payroll");
  const tc = useTranslations("common");
  const categories: readonly string[] = kind === "EARNING" ? EARNING_CATEGORIES : DEDUCTION_CATEGORIES;
  const form = useSubmit();
  const [v, setV] = useState({ category: type?.category ?? categories[0]!, name: type?.name ?? "", taxable: type?.taxable ?? true, pretax: type?.pretax ?? "NONE", isActive: type?.isActive ?? true });
  async function submit(event: FormEvent) {
    event.preventDefault();
    const input = { kind, ...v };
    const saved = await form.submit(() => (type ? api.hr.updatePayItemType(type.id, input) : api.hr.createPayItemType(input)));
    if (saved) onSaved();
  }
  const catName = (c: string) => t(`${kind === "EARNING" ? "earning" : "deduction"}.${c}` as "earning.OTHER");
  return (
    <Modal
      open
      onClose={onClose}
      title={type ? t("types.edit") : kind === "EARNING" ? t("types.addEarning") : t("types.addDeduction")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="type-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      <form id="type-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <Field htmlFor="type-category" label={t("types.category")} hint={t("types.categoryHint")} error={form.errorFor("category")}>
          <Select id="type-category" value={v.category} onChange={(c) => setV({ ...v, category: c })}>
            {categories.map((c) => (
              <option key={c} value={c}>
                {catName(c)}
              </option>
            ))}
          </Select>
        </Field>
        <Field htmlFor="type-name" label={t("types.name")} optionalLabel={tc("optional")} hint={t("types.nameHint")} error={form.errorFor("name")}>
          <Input id="type-name" value={v.name} maxLength={60} placeholder={catName(v.category)} onChange={(e) => setV({ ...v, name: e.target.value })} />
        </Field>
        {kind === "EARNING" ? (
          <label className="checkbox-row">
            <input type="checkbox" checked={v.taxable} onChange={(e) => setV({ ...v, taxable: e.target.checked })} />
            {t("types.taxableLabel")}
          </label>
        ) : (
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">{t("types.pretaxLabel")}</legend>
            <div className="flex flex-col gap-2">
              {PRETAX_KINDS.map((k) => (
                <label key={k} className="checkbox-row">
                  <input type="radio" name="type-pretax" checked={v.pretax === k} onChange={() => setV({ ...v, pretax: k })} />
                  {t(`pretaxLong.${k}`)}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <label className="checkbox-row">
          <input type="checkbox" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />
          {t("inUse")}
        </label>
      </form>
    </Modal>
  );
}

// ---- Tax rules ----

function TaxRules({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("payroll");
  const th = useTranslations("hr");
  const money = useMoney();
  const name = useLineName();
  const jurisdiction = useJurisdiction();
  const list = useLoad(() => api.hr.taxRules(), []);
  const removal = useSubmit();
  const [editing, setEditing] = useState<TaxRule | "new" | null>(null);
  const [deleting, setDeleting] = useState<TaxRule | null>(null);
  const add = canEdit && (
    <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing("new")}>
      <Icon name="plus" className="h-4 w-4" />
      {t("rules.add")}
    </button>
  );
  const describe = (r: TaxRule) =>
    [
      t(`rules.kind.${r.kind}`),
      r.rate !== null ? `${r.rate} %` : null,
      r.wageCap !== null ? t("rules.upTo", { amount: money(r.wageCap) }) : null,
      r.kind === "INCOME_TAX" && !r.builtIn ? t("rules.brackets", { count: r.brackets.length }) : null,
      r.builtIn ? t("rules.years", { years: r.years.join(", ") }) : r.year ? t("rules.onlyYear", { year: r.year }) : t("rules.everyYear"),
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <Section title={t("rules.title")} actions={add}>
      <p className="-mt-2 mb-4 text-sm text-text-muted">{t("rules.intro")}</p>
      {list.error ? (
        <ErrorNotice message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingRows rows={5} />
      ) : (
        <ul className="divide-y">
          {list.data.map((r) => (
            <li key={r.code} className={`flex flex-wrap items-center gap-3 py-3 ${r.replaced || !r.isActive ? "opacity-60" : ""}`}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {r.name ?? name({ kind: "TAX", category: r.code, label: null })}
                  <span className="text-xs font-normal text-text-faint">{jurisdiction(r.country, r.region)}</span>
                  {r.builtIn ? <Badge>{r.replaced ? t("rules.replaced") : t("rules.builtIn")}</Badge> : <Badge tone="brand">{t("rules.own")}</Badge>}
                  {!r.isActive && <Badge>{th("inactive")}</Badge>}
                </p>
                <p className="text-xs text-text-muted">{describe(r)}</p>
              </div>
              {canEdit && !r.builtIn && (
                <span className="flex gap-1">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(r)}>
                    <Icon name="pencil" className="h-4 w-4" />
                    {th("edit")}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm !px-2 text-error" aria-label={th("delete")} onClick={() => setDeleting(r)}>
                    <Icon name="trash" className="h-4 w-4" />
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="field-hint mt-2">{t("rules.updateHint")}</p>
      {editing && (
        <TaxRuleDialog
          rule={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void list.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t("rules.deleteTitle", { name: deleting?.name ?? "" })}
        body={t("rules.deleteBody")}
        confirmLabel={th("delete")}
        pending={removal.pending}
        error={removal.formError}
        onConfirm={() =>
          void removal
            .submit(async () => {
              await api.hr.removeTaxRule(deleting!.id!);
              return true;
            })
            .then((ok) => {
              if (!ok) return;
              setDeleting(null);
              void list.reload();
            })
        }
        onClose={() => setDeleting(null)}
      />
    </Section>
  );
}

function TaxRuleDialog({ rule, onClose, onSaved }: { rule: TaxRule | null; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("payroll");
  const th = useTranslations("hr");
  const tc = useTranslations("common");
  const countries = useCountries();
  const form = useSubmit();
  const [v, setV] = useState({
    name: rule?.name ?? "",
    country: rule?.country ?? "",
    region: rule?.region ?? "",
    kind: (rule?.kind ?? "EMPLOYEE_CONTRIBUTION") as TaxRuleKind,
    year: rule?.year ? String(rule.year) : "",
    rate: rule?.rate === null || rule?.rate === undefined ? "" : String(rule.rate),
    wageCap: rule?.wageCap === null || rule?.wageCap === undefined ? "" : String(rule.wageCap),
    brackets: (rule?.brackets.length ? rule.brackets : [{ over: 0, rate: 0 }]).map((b) => ({ over: String(b.over), rate: String(b.rate) })),
    standardDeduction: String(rule?.standardDeduction ?? ""),
    allowanceCredit: String(rule?.allowanceCredit ?? ""),
    isActive: rule?.isActive ?? true,
  });
  const income = v.kind === "INCOME_TAX";
  const err = (f: string) => form.errorFor(f) ?? undefined;
  async function submit(event: FormEvent) {
    event.preventDefault();
    const input = {
      name: v.name,
      country: v.country,
      region: v.region || null,
      kind: v.kind,
      year: v.year === "" ? null : Number(v.year),
      rate: income || v.rate === "" ? null : Number(v.rate),
      wageCap: income ? null : v.wageCap || null,
      brackets: income ? v.brackets.map((b) => ({ over: Number(b.over || 0), rate: Number(b.rate || 0) })) : [],
      standardDeduction: income ? v.standardDeduction || null : null,
      allowanceCredit: income ? v.allowanceCredit || null : null,
      isActive: v.isActive,
    };
    const saved = await form.submit(() => (rule?.id ? api.hr.updateTaxRule(rule.id, input) : api.hr.createTaxRule(input)));
    if (saved) onSaved();
  }
  const setBracket = (i: number, key: "over" | "rate", value: string) => setV({ ...v, brackets: v.brackets.map((b, j) => (j === i ? { ...b, [key]: value } : b)) });
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={rule ? t("rules.edit") : t("rules.add")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="tax-rule-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      <form id="tax-rule-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field htmlFor="rule-name" label={t("rules.name")} error={err("name")}>
            <Input id="rule-name" value={v.name} maxLength={80} placeholder={t("rules.namePlaceholder")} onChange={(e) => setV({ ...v, name: e.target.value })} invalid={!!err("name")} />
          </Field>
          <Field htmlFor="rule-kind" label={t("rules.kindLabel")}>
            <Select id="rule-kind" value={v.kind} onChange={(k) => setV({ ...v, kind: k as TaxRuleKind })}>
              {TAX_RULE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`rules.kind.${k}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field htmlFor="rule-country" label={th("fields.taxCountry")} error={err("country")}>
            <Select id="rule-country" value={v.country} onChange={(c) => setV({ ...v, country: c, region: "" })}>
              <option value="">{t("rules.chooseCountry")}</option>
              {countries.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field htmlFor="rule-region" label={th("fields.taxState")} optionalLabel={tc("optional")} hint={t("rules.regionHint")} error={err("region")}>
            {v.country === "US" ? (
              <Select id="rule-region" value={v.region} onChange={(r) => setV({ ...v, region: r })}>
                <option value="">{t("rules.wholeCountry")}</option>
                {US_STATES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            ) : (
              <Input id="rule-region" value={v.region} maxLength={10} disabled={!v.country} onChange={(e) => setV({ ...v, region: e.target.value })} />
            )}
          </Field>
          <Field htmlFor="rule-year" label={t("rules.year")} optionalLabel={tc("optional")} hint={t("rules.yearHint")} error={err("year")}>
            <Input id="rule-year" type="number" min={2000} max={2100} value={v.year} onChange={(e) => setV({ ...v, year: e.target.value })} />
          </Field>
        </div>
        {income ? (
          <>
            <fieldset>
              <legend className="mb-1 text-sm font-semibold">{t("rules.bracketsLabel")}</legend>
              <p className="field-hint mb-2">{t("rules.bracketsHint")}</p>
              {err("brackets") && <p className="field-error mb-2">{err("brackets")}</p>}
              <ul className="flex flex-col gap-2">
                {v.brackets.map((b, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <label htmlFor={`bracket-over-${i}`} className="text-sm text-text-muted">
                      {t("rules.from")}
                    </label>
                    <Input id={`bracket-over-${i}`} type="number" min={0} className="!w-36 text-right" value={b.over} disabled={i === 0} onChange={(e) => setBracket(i, "over", e.target.value)} />
                    <label htmlFor={`bracket-rate-${i}`} className="text-sm text-text-muted">
                      {t("rules.rateShort")}
                    </label>
                    <Input id={`bracket-rate-${i}`} type="number" min={0} max={100} step={0.01} className="!w-24 text-right" value={b.rate} onChange={(e) => setBracket(i, "rate", e.target.value)} />
                    <span className="text-sm text-text-muted">%</span>
                    {i > 0 && (
                      <button type="button" className="btn btn-ghost btn-sm !px-2" aria-label={th("removeLine")} onClick={() => setV({ ...v, brackets: v.brackets.filter((_, j) => j !== i) })}>
                        <Icon name="close" className="h-4 w-4" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <button type="button" className="mt-2 text-xs font-semibold text-brand-text hover:underline" onClick={() => setV({ ...v, brackets: [...v.brackets, { over: "", rate: "" }] })}>
                {t("rules.addBracket")}
              </button>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field htmlFor="rule-std" label={t("rules.standardDeduction")} optionalLabel={tc("optional")} hint={t("rules.standardDeductionHint")} error={err("standardDeduction")}>
                <Input id="rule-std" type="number" min={0} step={0.01} value={v.standardDeduction} onChange={(e) => setV({ ...v, standardDeduction: e.target.value })} />
              </Field>
              <Field htmlFor="rule-credit" label={t("rules.allowanceCredit")} optionalLabel={tc("optional")} hint={t("rules.allowanceCreditHint")} error={err("allowanceCredit")}>
                <Input id="rule-credit" type="number" min={0} step={0.01} value={v.allowanceCredit} onChange={(e) => setV({ ...v, allowanceCredit: e.target.value })} />
              </Field>
            </div>
          </>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field htmlFor="rule-rate" label={t("rules.rate")} error={err("rate")}>
              <Input id="rule-rate" type="number" min={0} max={100} step={0.001} value={v.rate} onChange={(e) => setV({ ...v, rate: e.target.value })} invalid={!!err("rate")} />
            </Field>
            <Field htmlFor="rule-cap" label={t("rules.wageCap")} optionalLabel={tc("optional")} hint={t("rules.wageCapHint")} error={err("wageCap")}>
              <Input id="rule-cap" type="number" min={0} step={0.01} value={v.wageCap} onChange={(e) => setV({ ...v, wageCap: e.target.value })} />
            </Field>
          </div>
        )}
        <label className="checkbox-row">
          <input type="checkbox" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />
          {t("inUse")}
        </label>
      </form>
    </Modal>
  );
}
