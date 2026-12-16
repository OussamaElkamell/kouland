"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { BREAK_KINDS, EMPLOYMENT_TYPES_HR, US_STATES, type BreakPolicy, type OvertimeRule } from "@kouland/contracts";
import { Field, Icon, Input } from "@kouland/ui";
import { Section, useCountries, useJurisdiction } from "@/admin/hr/hr-ui";
import { useHours } from "@/admin/hr/timesheet-ui";
import { useLoad, useSubmit } from "@/admin/hooks";
import { Badge, ConfirmDialog, EmptyState, ErrorNotice, FormError, LoadingRows, Modal, Select } from "@/admin/ui";
import { DateInput } from "@/components/date-input";
import { api } from "@/lib/api";

/** Hours typed by people ("7.5") ↔ minutes kept by the API (450). Empty stays empty (no rule). */
const toMinutes = (hours: string) => (hours.trim() === "" ? null : Math.round(Number(hours) * 60));
const toHours = (minutes: number | null | undefined) => (minutes === null || minutes === undefined ? "" : String(Math.round((minutes / 60) * 100) / 100));

/** First day of the workweek (for weekly overtime) and where weekly or every-two-weeks pay periods start. */
export function TimesheetSettings({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("timesheets");
  const th = useTranslations("hr");
  const tc = useTranslations("common");
  const settings = useLoad(() => api.hr.settings(), []);
  const form = useSubmit();
  const [workweekStart, setWorkweekStart] = useState("7");
  const [anchor, setAnchor] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!settings.data) return;
    setWorkweekStart(String(settings.data.workweekStart));
    setAnchor(settings.data.periodAnchor);
  }, [settings.data]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const result = await form.submit(async () => api.hr.updateSettings({ ...(await api.hr.settings()), workweekStart: Number(workweekStart), periodAnchor: anchor }));
    if (result) {
      settings.setData(result);
      setSaved(true);
    }
  }

  return (
    <Section title={t("settings.title")}>
      <p className="-mt-2 mb-4 text-sm text-text-muted">{t("settings.intro")}</p>
      {settings.error ? (
        <ErrorNotice message={settings.error.message} onRetry={settings.reload} />
      ) : !settings.data ? (
        <LoadingRows rows={1} />
      ) : (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-4" noValidate>
          <FormError message={form.formError} />
          <Field htmlFor="ts-week" label={t("settings.workweekStart")} hint={t("settings.workweekHint")} error={form.errorFor("workweekStart")}>
            <Select id="ts-week" value={workweekStart} onChange={setWorkweekStart} disabled={!canEdit}>
              {[7, 1, 2, 3, 4, 5, 6].map((d) => (
                <option key={d} value={String(d)}>
                  {th(`weekdayLong.${d}` as "weekdayLong.1")}
                </option>
              ))}
            </Select>
          </Field>
          <Field htmlFor="ts-anchor" label={t("settings.anchor")} hint={t("settings.anchorHint")} error={form.errorFor("periodAnchor")}>
            <DateInput id="ts-anchor" value={anchor} onChange={(v) => v && canEdit && setAnchor(v)} />
          </Field>
          {canEdit && (
            <button type="submit" className="btn btn-primary btn-sm mb-6" disabled={form.pending}>
              {form.pending ? tc("saving") : tc("save")}
            </button>
          )}
          {saved && <span className="mb-7 text-sm text-success">{th("settings.saved")}</span>}
        </form>
      )}
    </Section>
  );
}

// ---- Break policies ----

export function BreakPolicies({ canEdit, canDelete }: { canEdit: boolean; canDelete: boolean }) {
  const t = useTranslations("timesheets");
  const th = useTranslations("hr");
  const jurisdiction = useJurisdiction();
  const list = useLoad(() => api.hr.breakPolicies(), []);
  const removal = useSubmit();
  const [editing, setEditing] = useState<BreakPolicy | "new" | null>(null);
  const [deleting, setDeleting] = useState<BreakPolicy | null>(null);

  const add = canEdit && (
    <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing("new")}>
      <Icon name="plus" className="h-4 w-4" />
      {t("breaks.add")}
    </button>
  );

  async function remove() {
    if (!deleting) return;
    const done = await removal.submit(async () => {
      await api.hr.removeBreakPolicy(deleting.id);
      return true;
    });
    if (done) {
      setDeleting(null);
      void list.reload();
    }
  }

  const describe = (p: BreakPolicy) =>
    [
      p.paid ? t("breaks.paidUpTo", { minutes: p.minutes }) : t("breaks.unpaidAtLeast", { minutes: p.minutes }),
      p.maxPerDay !== null ? t("breaks.perDay", { count: p.maxPerDay }) : null,
      p.minShiftMinutes ? t("breaks.fromShift", { hours: toHours(p.minShiftMinutes) }) : null,
      p.dueAfterMinutes !== null ? t("breaks.dueAfter", { hours: toHours(p.dueAfterMinutes) }) : null,
      p.country ? jurisdiction(p.country, p.region) : t("breaks.everywhere"),
      p.employmentTypes.length ? p.employmentTypes.map((e) => th(`employmentType.${e}`)).join(", ") : null,
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <Section title={t("breaks.title")} actions={add}>
      <p className="-mt-2 mb-4 text-sm text-text-muted">{t("breaks.intro")}</p>
      {list.error ? (
        <ErrorNotice message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingRows rows={2} />
      ) : list.data.length === 0 ? (
        <EmptyState icon="clock" title={t("breaks.empty")} body={t("breaks.emptyBody")} action={add || undefined} />
      ) : (
        <ul className="divide-y">
          {list.data.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {p.name}
                  <Badge tone={p.kind === "MEAL" ? "info" : "neutral"}>{t(`breaks.kind.${p.kind}`)}</Badge>
                  {!p.isActive && <Badge>{th("inactive")}</Badge>}
                </p>
                <p className="text-xs text-text-muted">{describe(p)}</p>
              </div>
              {canEdit && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(p)}>
                  <Icon name="pencil" className="h-4 w-4" />
                  {th("edit")}
                </button>
              )}
              {canDelete && (
                <button type="button" className="btn btn-ghost btn-sm !px-2 text-error" aria-label={th("delete")} onClick={() => setDeleting(p)}>
                  <Icon name="trash" className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <BreakDialog
          policy={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void list.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t("breaks.deleteTitle", { name: deleting?.name ?? "" })}
        body={t("breaks.deleteBody")}
        confirmLabel={th("delete")}
        pending={removal.pending}
        error={removal.formError}
        onConfirm={() => void remove()}
        onClose={() => setDeleting(null)}
      />
    </Section>
  );
}

/** Country and (in the US) state fields shared by both rule forms. */
function PlaceFields({ country, region, onChange, error, optional }: { country: string; region: string; onChange: (country: string, region: string) => void; error: (field: string) => string | undefined; optional: boolean }) {
  const t = useTranslations("timesheets");
  const th = useTranslations("hr");
  const countries = useCountries();
  return (
    <>
      <Field htmlFor="rule-country" label={th("fields.taxCountry")} error={error("country")}>
        <Select id="rule-country" value={country} onChange={(v) => onChange(v, "")}>
          {optional && <option value="">{t("breaks.everywhere")}</option>}
          {countries.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field htmlFor="rule-region" label={th("fields.taxState")} error={error("region")}>
        {country === "US" ? (
          <Select id="rule-region" value={region} onChange={(v) => onChange(country, v)}>
            <option value="">{t("wholeCountry")}</option>
            {US_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        ) : (
          <Input id="rule-region" value={region} maxLength={10} disabled={!country} placeholder={t("wholeCountry")} onChange={(e) => onChange(country, e.target.value)} />
        )}
      </Field>
    </>
  );
}

function BreakDialog({ policy, onClose, onSaved }: { policy: BreakPolicy | null; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("timesheets");
  const th = useTranslations("hr");
  const tc = useTranslations("common");
  const form = useSubmit();
  const [v, setV] = useState({
    name: policy?.name ?? "",
    kind: policy?.kind ?? "MEAL",
    paid: policy?.paid ?? false,
    minutes: String(policy?.minutes ?? 30),
    maxPerDay: policy?.maxPerDay === null || policy?.maxPerDay === undefined ? "" : String(policy.maxPerDay),
    minShift: toHours(policy?.minShiftMinutes || null),
    dueAfter: toHours(policy?.dueAfterMinutes),
    employmentTypes: policy?.employmentTypes ?? [],
    country: policy?.country ?? "",
    region: policy?.region ?? "",
    isActive: policy?.isActive ?? true,
  });
  const err = (field: string) => form.errorFor(field) ?? undefined;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const input = {
      name: v.name,
      kind: v.kind,
      paid: v.paid,
      minutes: Number(v.minutes),
      maxPerDay: v.maxPerDay.trim() === "" ? null : Number(v.maxPerDay),
      minShiftMinutes: toMinutes(v.minShift) ?? 0,
      dueAfterMinutes: toMinutes(v.dueAfter),
      employmentTypes: v.employmentTypes,
      country: v.country || null,
      region: v.region || null,
      isActive: v.isActive,
    };
    const saved = await form.submit(() => (policy ? api.hr.updateBreakPolicy(policy.id, input) : api.hr.createBreakPolicy(input)));
    if (saved) onSaved();
  }

  return (
    <Modal
      open
      onClose={onClose}
      wide
      title={policy ? t("breaks.edit") : t("breaks.add")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="break-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      <form id="break-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field htmlFor="break-name" label={t("breaks.name")} error={err("name")}>
            <Input id="break-name" value={v.name} maxLength={80} placeholder={t("breaks.namePlaceholder")} onChange={(e) => setV({ ...v, name: e.target.value })} invalid={!!err("name")} />
          </Field>
          <Field htmlFor="break-kind" label={t("breaks.kindLabel")} hint={t(`breaks.kindHint.${v.kind}`)}>
            <Select id="break-kind" value={v.kind} onChange={(kind) => setV({ ...v, kind: kind as typeof v.kind })}>
              {BREAK_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`breaks.kind.${k}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <fieldset className="flex flex-wrap gap-4">
          <legend className="sr-only">{t("breaks.payLabel")}</legend>
          <label className="checkbox-row">
            <input type="radio" name="break-paid" checked={!v.paid} onChange={() => setV({ ...v, paid: false })} />
            {t("breaks.unpaid")}
          </label>
          <label className="checkbox-row">
            <input type="radio" name="break-paid" checked={v.paid} onChange={() => setV({ ...v, paid: true })} />
            {t("breaks.paid")}
          </label>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field htmlFor="break-minutes" label={v.paid ? t("breaks.paidMinutes") : t("breaks.minMinutes")} error={err("minutes")}>
            <Input id="break-minutes" type="number" min={1} max={240} value={v.minutes} onChange={(e) => setV({ ...v, minutes: e.target.value })} invalid={!!err("minutes")} />
          </Field>
          <Field htmlFor="break-max" label={t("breaks.maxPerDay")} optionalLabel={tc("optional")} error={err("maxPerDay")}>
            <Input id="break-max" type="number" min={0} max={20} value={v.maxPerDay} onChange={(e) => setV({ ...v, maxPerDay: e.target.value })} />
          </Field>
          <Field htmlFor="break-shift" label={t("breaks.minShift")} optionalLabel={tc("optional")} hint={t("breaks.inHours")} error={err("minShiftMinutes")}>
            <Input id="break-shift" type="number" min={0} step={0.5} value={v.minShift} onChange={(e) => setV({ ...v, minShift: e.target.value })} />
          </Field>
          <Field htmlFor="break-due" label={t("breaks.dueAfterLabel")} optionalLabel={tc("optional")} hint={t("breaks.inHours")} error={err("dueAfterMinutes")}>
            <Input id="break-due" type="number" min={0} step={0.5} value={v.dueAfter} onChange={(e) => setV({ ...v, dueAfter: e.target.value })} />
          </Field>
        </div>
        <p className="field-hint -mt-2">{t("breaks.owedHint")}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <PlaceFields country={v.country} region={v.region} optional error={err} onChange={(country, region) => setV({ ...v, country, region })} />
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">{t("breaks.who")}</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {EMPLOYMENT_TYPES_HR.map((type) => (
              <label key={type} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={v.employmentTypes.includes(type)}
                  onChange={(e) => setV({ ...v, employmentTypes: e.target.checked ? [...v.employmentTypes, type] : v.employmentTypes.filter((x) => x !== type) })}
                />
                {th(`employmentType.${type}`)}
              </label>
            ))}
          </div>
          <p className="field-hint mt-1">{t("breaks.whoHint")}</p>
        </fieldset>
        <label className="checkbox-row">
          <input type="checkbox" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} />
          {t("breaks.active")}
        </label>
      </form>
    </Modal>
  );
}

// ---- Overtime rules ----

export function OvertimeRules({ canEdit, canDelete }: { canEdit: boolean; canDelete: boolean }) {
  const t = useTranslations("timesheets");
  const th = useTranslations("hr");
  const hours = useHours();
  const jurisdiction = useJurisdiction();
  const list = useLoad(() => api.hr.overtimeRules(), []);
  const removal = useSubmit();
  const [editing, setEditing] = useState<OvertimeRule | "new" | null>(null);
  const [deleting, setDeleting] = useState<OvertimeRule | null>(null);

  async function remove() {
    if (!deleting?.id) return;
    const id = deleting.id;
    const done = await removal.submit(async () => {
      await api.hr.removeOvertimeRule(id);
      return true;
    });
    if (done) {
      setDeleting(null);
      void list.reload();
    }
  }

  const describe = (r: OvertimeRule) =>
    [
      r.dailyMinutes !== null ? t("overtime.daily", { time: hours(r.dailyMinutes) }) : null,
      r.doubleDailyMinutes !== null ? t("overtime.doubleDaily", { time: hours(r.doubleDailyMinutes) }) : null,
      r.weeklyMinutes !== null ? t("overtime.weekly", { time: hours(r.weeklyMinutes) }) : null,
      r.seventhDay ? t("overtime.seventh") : null,
      t("overtime.rates", { overtime: r.overtimeRate, double: r.doubleRate }),
    ]
      .filter(Boolean)
      .join(" · ");

  const add = canEdit && (
    <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing("new")}>
      <Icon name="plus" className="h-4 w-4" />
      {t("overtime.add")}
    </button>
  );

  return (
    <Section title={t("overtime.title")} actions={add}>
      <p className="-mt-2 mb-4 text-sm text-text-muted">{t("overtime.intro")}</p>
      {list.error ? (
        <ErrorNotice message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingRows rows={3} />
      ) : (
        <ul className="divide-y">
          {list.data.map((r) => (
            <li key={r.id ?? `${r.country}-${r.region}`} className={`flex flex-wrap items-center gap-3 py-3 ${r.replaced ? "opacity-60" : ""}`}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {r.name}
                  <span className="text-xs font-normal text-text-faint">{jurisdiction(r.country, r.region)}</span>
                  {r.builtIn ? <Badge>{r.replaced ? t("overtime.replaced") : t("overtime.builtIn")}</Badge> : <Badge tone="brand">{t("overtime.own")}</Badge>}
                </p>
                <p className="text-xs text-text-muted">{describe(r)}</p>
                {r.note && <p className="text-xs text-warning">{t(`overtime.note.${r.note}`)}</p>}
              </div>
              {canEdit && (r.builtIn ? !r.replaced : true) && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(r)}>
                  <Icon name="pencil" className="h-4 w-4" />
                  {r.builtIn ? t("overtime.customize") : th("edit")}
                </button>
              )}
              {canDelete && !r.builtIn && (
                <button type="button" className="btn btn-ghost btn-sm !px-2 text-error" aria-label={th("delete")} onClick={() => setDeleting(r)}>
                  <Icon name="trash" className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <OvertimeDialog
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
        title={t("overtime.deleteTitle", { name: deleting?.name ?? "" })}
        body={t("overtime.deleteBody")}
        confirmLabel={th("delete")}
        pending={removal.pending}
        error={removal.formError}
        onConfirm={() => void remove()}
        onClose={() => setDeleting(null)}
      />
    </Section>
  );
}

/** A built-in rule opens as a copy: saving makes the workspace's own rule for that place. */
function OvertimeDialog({ rule, onClose, onSaved }: { rule: OvertimeRule | null; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("timesheets");
  const tc = useTranslations("common");
  const form = useSubmit();
  const editsOwn = rule !== null && !rule.builtIn;
  const [v, setV] = useState({
    name: rule?.name ?? "",
    country: rule?.country ?? "",
    region: rule?.region ?? "",
    daily: toHours(rule?.dailyMinutes),
    doubleDaily: toHours(rule?.doubleDailyMinutes),
    weekly: toHours(rule ? rule.weeklyMinutes : 2400),
    seventhDay: rule?.seventhDay ?? false,
    overtimeRate: String(rule?.overtimeRate ?? 1.5),
    doubleRate: String(rule?.doubleRate ?? 2),
  });
  const err = (field: string) => form.errorFor(field) ?? undefined;
  const hoursField = (key: "daily" | "doubleDaily" | "weekly", field: string, label: string) => (
    <Field htmlFor={`ot-${key}`} label={label} optionalLabel={tc("optional")} hint={t("breaks.inHours")} error={err(field)}>
      <Input id={`ot-${key}`} type="number" min={0} step={0.5} value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} invalid={!!err(field)} />
    </Field>
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    const input = {
      name: v.name,
      country: v.country || null,
      region: v.region || null,
      dailyMinutes: toMinutes(v.daily),
      doubleDailyMinutes: toMinutes(v.doubleDaily),
      weeklyMinutes: toMinutes(v.weekly),
      seventhDay: v.seventhDay,
      overtimeRate: Number(v.overtimeRate),
      doubleRate: Number(v.doubleRate),
    };
    const saved = await form.submit(() => (editsOwn ? api.hr.updateOvertimeRule(rule!.id!, input) : api.hr.createOvertimeRule(input)));
    if (saved) onSaved();
  }

  return (
    <Modal
      open
      onClose={onClose}
      wide
      title={editsOwn ? t("overtime.edit") : rule ? t("overtime.customizeTitle", { name: rule.name }) : t("overtime.add")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="overtime-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      <form id="overtime-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        {rule?.builtIn && <p className="rounded-lg bg-info/10 px-4 py-3 text-sm">{t("overtime.customizeHint")}</p>}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field htmlFor="ot-name" label={t("overtime.name")} error={err("name")}>
            <Input id="ot-name" value={v.name} maxLength={80} onChange={(e) => setV({ ...v, name: e.target.value })} invalid={!!err("name")} />
          </Field>
          <PlaceFields country={v.country} region={v.region} optional={false} error={err} onChange={(country, region) => setV({ ...v, country, region })} />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {hoursField("daily", "dailyMinutes", t("overtime.dailyLabel"))}
          {hoursField("doubleDaily", "doubleDailyMinutes", t("overtime.doubleDailyLabel"))}
          {hoursField("weekly", "weeklyMinutes", t("overtime.weeklyLabel"))}
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field htmlFor="ot-rate" label={t("overtime.rateLabel")} error={err("overtimeRate")}>
            <Input id="ot-rate" type="number" min={1} max={5} step={0.05} value={v.overtimeRate} onChange={(e) => setV({ ...v, overtimeRate: e.target.value })} />
          </Field>
          <Field htmlFor="ot-double-rate" label={t("overtime.doubleRateLabel")} error={err("doubleRate")}>
            <Input id="ot-double-rate" type="number" min={1} max={5} step={0.05} value={v.doubleRate} onChange={(e) => setV({ ...v, doubleRate: e.target.value })} />
          </Field>
        </div>
        <label className="checkbox-row">
          <input type="checkbox" checked={v.seventhDay} onChange={(e) => setV({ ...v, seventhDay: e.target.checked })} />
          {t("overtime.seventhLabel")}
        </label>
        <p className="field-hint -mt-2">{t("overtime.emptyHint")}</p>
      </form>
    </Modal>
  );
}
