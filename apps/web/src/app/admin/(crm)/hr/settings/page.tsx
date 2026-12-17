"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { scheduleDayMinutes, type ScheduleDay, type WorkSchedule } from "@kouland/contracts";
import { Field, Icon, Input, Textarea } from "@kouland/ui";
import { HrTabs, Section } from "@/admin/hr/hr-ui";
import { AlertSettings, PrivacySettings, RetentionSettings } from "@/admin/hr/hr-settings-cards";
import { BreakPolicies, OvertimeRules, TimesheetSettings } from "@/admin/hr/time-rules";
import { useLoad, useSubmit } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { Badge, ConfirmDialog, EmptyState, ErrorNotice, FormError, LoadingRows, Modal, PageHeader } from "@/admin/ui";
import { api } from "@/lib/api";

const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** "40 h" or "37.5 h" a week. */
const weeklyHours = (days: ScheduleDay[]) => Math.round((days.reduce((sum, d) => sum + scheduleDayMinutes(d), 0) / 60) * 10) / 10;

/** HR → Settings: company details, employee numbers, schedules, time rules, notifications, privacy and retention. */
export default function HrSettingsPage() {
  const t = useTranslations("hr");
  const { can } = useCan();
  if (!can("HR", "VIEW")) return <ErrorNotice message={t("noAccess")} />;
  return (
    <>
      <PageHeader title={t("title")} subtitle={t("settings.subtitle")} />
      <HrTabs active="settings" />
      <div className="flex flex-col gap-6">
        <CompanySettings canEdit={can("HR", "EDIT")} />
        <NumberSettings canEdit={can("HR", "EDIT")} />
        <Schedules canEdit={can("HR", "EDIT")} canDelete={can("HR", "MANAGE")} />
        <TimesheetSettings canEdit={can("HR", "EDIT")} />
        {can("ATTENDANCE", "VIEW") && (
          <>
            <BreakPolicies canEdit={can("ATTENDANCE", "EDIT")} canDelete={can("ATTENDANCE", "MANAGE")} />
            <OvertimeRules canEdit={can("ATTENDANCE", "EDIT")} canDelete={can("ATTENDANCE", "MANAGE")} />
          </>
        )}
        <AlertSettings canEdit={can("HR", "EDIT")} />
        <PrivacySettings canEdit={can("HR", "EDIT")} />
        <RetentionSettings canEdit={can("HR", "MANAGE")} />
      </div>
    </>
  );
}

/** What paystubs print under the company's name. Paystubs already made keep what they had. */
function CompanySettings({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("portal");
  const th = useTranslations("hr");
  const tc = useTranslations("common");
  const settings = useLoad(() => api.hr.settings(), []);
  const form = useSubmit();
  const [values, setValues] = useState({ companyAddress: "", companyPhone: "", companyTaxId: "" });
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (settings.data) setValues({ companyAddress: settings.data.companyAddress, companyPhone: settings.data.companyPhone, companyTaxId: settings.data.companyTaxId });
  }, [settings.data]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const result = await form.submit(async () => api.hr.updateSettings({ ...(await api.hr.settings()), ...values }));
    if (result) {
      settings.setData(result);
      setSaved(true);
    }
  }

  return (
    <Section title={t("company")}>
      <p className="-mt-2 mb-4 text-sm text-text-muted">{t("companyHint")}</p>
      {settings.error ? (
        <ErrorNotice message={settings.error.message} onRetry={settings.reload} />
      ) : !settings.data ? (
        <LoadingRows rows={2} />
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
          <FormError message={form.formError} />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <Field htmlFor="co-address" label={t("companyAddress")} error={form.errorFor("companyAddress")}>
                <Textarea id="co-address" rows={3} value={values.companyAddress} disabled={!canEdit} onChange={(e) => setValues({ ...values, companyAddress: e.target.value })} />
              </Field>
            </div>
            <Field htmlFor="co-phone" label={t("companyPhone")} error={form.errorFor("companyPhone")}>
              <Input id="co-phone" type="tel" value={values.companyPhone} disabled={!canEdit} onChange={(e) => setValues({ ...values, companyPhone: e.target.value })} />
            </Field>
            <Field htmlFor="co-tax" label={t("companyTaxId")} hint={t("companyTaxIdHint")} error={form.errorFor("companyTaxId")}>
              <Input id="co-tax" value={values.companyTaxId} disabled={!canEdit} onChange={(e) => setValues({ ...values, companyTaxId: e.target.value })} />
            </Field>
          </div>
          {canEdit && (
            <div className="flex items-center gap-3">
              <button type="submit" className="btn btn-primary btn-sm" disabled={form.pending}>
                {form.pending ? tc("saving") : tc("save")}
              </button>
              {saved && <span className="text-sm text-success">{th("settings.saved")}</span>}
            </div>
          )}
        </form>
      )}
    </Section>
  );
}

function NumberSettings({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const settings = useLoad(() => api.hr.settings(), []);
  const form = useSubmit();
  const [prefix, setPrefix] = useState("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (settings.data) setPrefix(settings.data.employeeNumberPrefix);
  }, [settings.data]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const result = await form.submit(async () => api.hr.updateSettings({ ...(await api.hr.settings()), employeeNumberPrefix: prefix }));
    if (result) {
      settings.setData(result);
      setSaved(true);
    }
  }

  return (
    <Section title={t("settings.numbers")}>
      {settings.error ? (
        <ErrorNotice message={settings.error.message} onRetry={settings.reload} />
      ) : !settings.data ? (
        <LoadingRows rows={1} />
      ) : (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-4" noValidate>
          <FormError message={form.formError} />
          <Field htmlFor="hr-prefix" label={t("settings.prefix")} hint={t("settings.prefixHint", { example: `${prefix.toUpperCase()}0001` })} error={form.errorFor("employeeNumberPrefix")}>
            <Input id="hr-prefix" value={prefix} maxLength={10} disabled={!canEdit} onChange={(e) => setPrefix(e.target.value)} className="!w-40 uppercase" invalid={!!form.errorFor("employeeNumberPrefix")} />
          </Field>
          {canEdit && (
            <button type="submit" className="btn btn-primary btn-sm mb-6" disabled={form.pending}>
              {form.pending ? tc("saving") : tc("save")}
            </button>
          )}
          {saved && <span className="mb-7 text-sm text-success">{t("settings.saved")}</span>}
        </form>
      )}
    </Section>
  );
}

function Schedules({ canEdit, canDelete }: { canEdit: boolean; canDelete: boolean }) {
  const t = useTranslations("hr");
  const schedules = useLoad(() => api.hr.schedules(true), []);
  const removal = useSubmit();
  const [editing, setEditing] = useState<WorkSchedule | "new" | null>(null);
  const [deleting, setDeleting] = useState<WorkSchedule | null>(null);

  async function remove() {
    if (!deleting) return;
    const done = await removal.submit(async () => {
      await api.hr.removeSchedule(deleting.id);
      return true;
    });
    if (done) {
      setDeleting(null);
      void schedules.reload();
    }
  }

  const add = canEdit && (
    <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing("new")}>
      <Icon name="plus" className="h-4 w-4" />
      {t("schedules.add")}
    </button>
  );

  return (
    <Section title={t("schedules.title")} actions={add}>
      <p className="-mt-2 mb-4 text-sm text-text-muted">{t("schedules.intro")}</p>
      {schedules.error ? (
        <ErrorNotice message={schedules.error.message} onRetry={schedules.reload} />
      ) : !schedules.data ? (
        <LoadingRows rows={2} />
      ) : schedules.data.length === 0 ? (
        <EmptyState icon="calendar" title={t("schedules.empty")} body={t("schedules.emptyBody")} action={add || undefined} />
      ) : (
        <ul className="divide-y">
          {schedules.data.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {s.name}
                  {!s.isActive && <Badge>{t("inactive")}</Badge>}
                </p>
                <p className="text-xs text-text-muted">
                  <ScheduleSummary schedule={s} /> · {t("schedules.weekly", { hours: weeklyHours(s.days) })} · {t("schedules.grace", { minutes: s.graceMinutes })}
                  {s.timeZone ? ` · ${s.timeZone}` : ""} · {t("employeesCount", { count: s.employeeCount })}
                </p>
              </div>
              {canEdit && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(s)}>
                  <Icon name="pencil" className="h-4 w-4" />
                  {t("edit")}
                </button>
              )}
              {canDelete && s.employeeCount === 0 && (
                <button type="button" className="btn btn-ghost btn-sm !px-2 text-error" aria-label={t("delete")} onClick={() => setDeleting(s)}>
                  <Icon name="trash" className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <ScheduleDialog
          schedule={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void schedules.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t("schedules.deleteTitle", { name: deleting?.name ?? "" })}
        body={t("schedules.deleteBody")}
        confirmLabel={t("delete")}
        pending={removal.pending}
        error={removal.formError}
        onConfirm={() => void remove()}
        onClose={() => setDeleting(null)}
      />
    </Section>
  );
}

/** "Mon–Fri 09:00–17:00" style summary: consecutive days with the same hours are grouped. */
function ScheduleSummary({ schedule }: { schedule: WorkSchedule }) {
  const t = useTranslations("hr");
  if (schedule.days.length === 0) return <>{t("schedules.noDays")}</>;
  const groups: Array<{ from: number; to: number; hours: string }> = [];
  for (const d of schedule.days) {
    const hours = `${d.start}–${d.end}`;
    const last = groups[groups.length - 1];
    if (last && last.to === d.day - 1 && last.hours === hours) last.to = d.day;
    else groups.push({ from: d.day, to: d.day, hours });
  }
  const day = (n: number) => t(`weekday.${n}` as "weekday.1");
  return <>{groups.map((g) => `${g.from === g.to ? day(g.from) : `${day(g.from)}–${day(g.to)}`} ${g.hours}`).join(", ")}</>;
}

function ScheduleDialog({ schedule, onClose, onSaved }: { schedule: WorkSchedule | null; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("hr");
  const tc = useTranslations("common");
  const form = useSubmit();
  const [name, setName] = useState(schedule?.name ?? "");
  const [timeZone, setTimeZone] = useState(schedule?.timeZone ?? "");
  const [grace, setGrace] = useState(String(schedule?.graceMinutes ?? 5));
  const [isActive, setActive] = useState(schedule?.isActive ?? true);
  const [days, setDays] = useState<Record<number, { on: boolean; start: string; end: string }>>(() =>
    Object.fromEntries(
      DAYS.map((d) => {
        const found = schedule?.days.find((x) => x.day === d);
        // A new schedule starts as Monday to Friday, 9 to 5.
        return [d, found ? { on: true, start: found.start, end: found.end } : { on: !schedule && d <= 5, start: "09:00", end: "17:00" }];
      }),
    ),
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    const input = {
      name,
      timeZone,
      graceMinutes: Number(grace),
      isActive,
      days: DAYS.filter((d) => days[d]!.on).map((d) => ({ day: d, start: days[d]!.start, end: days[d]!.end })),
    };
    const saved = await form.submit(() => (schedule ? api.hr.updateSchedule(schedule.id, input) : api.hr.createSchedule(input)));
    if (saved) onSaved();
  }

  return (
    <Modal
      open
      onClose={onClose}
      wide
      title={schedule ? t("schedules.editTitle") : t("schedules.add")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="schedule-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      <form id="schedule-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field htmlFor="schedule-name" label={t("schedules.name")} error={form.errorFor("name")}>
            <Input id="schedule-name" value={name} maxLength={80} placeholder={t("schedules.namePlaceholder")} onChange={(e) => setName(e.target.value)} invalid={!!form.errorFor("name")} />
          </Field>
          <Field htmlFor="schedule-grace" label={t("schedules.graceLabel")} hint={t("schedules.graceHint")} error={form.errorFor("graceMinutes")}>
            <Input id="schedule-grace" type="number" min={0} max={240} value={grace} onChange={(e) => setGrace(e.target.value)} />
          </Field>
          <Field htmlFor="schedule-zone" label={t("schedules.timeZone")} optionalLabel={tc("optional")} hint={t("schedules.timeZoneHint")} error={form.errorFor("timeZone")}>
            <Input id="schedule-zone" value={timeZone} maxLength={60} placeholder="America/Chicago" onChange={(e) => setTimeZone(e.target.value)} invalid={!!form.errorFor("timeZone")} />
          </Field>
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">{t("schedules.days")}</legend>
          {form.errorFor("days") && <p className="field-error mb-2">{form.errorFor("days")}</p>}
          <div className="flex flex-col gap-2">
            {DAYS.map((d) => {
              const value = days[d]!;
              const update = (patch: Partial<typeof value>) => setDays((all) => ({ ...all, [d]: { ...value, ...patch } }));
              return (
                <div key={d} className="flex flex-wrap items-center gap-3">
                  <label className="checkbox-row w-32">
                    <input type="checkbox" checked={value.on} onChange={(e) => update({ on: e.target.checked })} />
                    {t(`weekdayLong.${d}` as "weekdayLong.1")}
                  </label>
                  {value.on ? (
                    <>
                      <input type="time" className="input !w-32" aria-label={t("schedules.start")} value={value.start} onChange={(e) => update({ start: e.target.value })} />
                      <span className="text-text-muted">–</span>
                      <input type="time" className="input !w-32" aria-label={t("schedules.end")} value={value.end} onChange={(e) => update({ end: e.target.value })} />
                    </>
                  ) : (
                    <span className="text-sm text-text-faint">{t("schedules.off")}</span>
                  )}
                </div>
              );
            })}
          </div>
        </fieldset>
        <label className="checkbox-row">
          <input type="checkbox" checked={isActive} onChange={(e) => setActive(e.target.checked)} />
          {t("schedules.activeLabel")}
        </label>
      </form>
    </Modal>
  );
}
