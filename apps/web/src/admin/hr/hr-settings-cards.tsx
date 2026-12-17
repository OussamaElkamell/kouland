"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { HR_ALERT_TYPES, type AlertChannels, type HrAlertSettings, type HrSettings, type HrSettingsInput } from "@kouland/contracts";
import { Field, Textarea } from "@kouland/ui";
import { useLoad, useSubmit } from "@/admin/hooks";
import { ErrorNotice, FormError, LoadingRows, Select } from "@/admin/ui";
import { api } from "@/lib/api";
import { Section } from "./hr-ui";
import { PrivacyText } from "./privacy-notice";

const CHANNELS = ["app", "email", "sms"] as const satisfies ReadonlyArray<keyof AlertChannels>;
const PHOTO_DAYS = [0, 30, 60, 90, 180, 365, 730, 1095];
const DOCUMENT_YEARS = [0, 1, 2, 3, 4, 5, 6, 7, 10];

/** One card of HR settings: loads them, and saves only its own part over what is stored now. */
function useSettingsCard<T extends object>(pick: (settings: HrSettings) => T) {
  const settings = useLoad(() => api.hr.settings(), []);
  const form = useSubmit();
  const [values, setValues] = useState<T | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (settings.data) setValues(pick(settings.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the stored settings change
  }, [settings.data]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!values) return;
    setSaved(false);
    const result = await form.submit(async () => api.hr.updateSettings({ ...(await api.hr.settings()), ...values } as HrSettingsInput));
    if (result) {
      settings.setData(result);
      setSaved(true);
    }
  }
  const change = (next: T) => {
    setValues(next);
    setSaved(false);
  };
  return { settings, form, values, change, saved, submit };
}

function Card({ card, title, hint, canEdit, children }: { card: Pick<ReturnType<typeof useSettingsCard>, "settings" | "form" | "saved" | "submit"> & { values: unknown }; title: string; hint: string; canEdit: boolean; children: ReactNode }) {
  const th = useTranslations("hr");
  const tc = useTranslations("common");
  return (
    <Section title={title}>
      <p className="-mt-2 mb-4 max-w-3xl text-sm text-text-muted">{hint}</p>
      {card.settings.error ? (
        <ErrorNotice message={card.settings.error.message} onRetry={card.settings.reload} />
      ) : !card.values ? (
        <LoadingRows rows={3} />
      ) : (
        <form onSubmit={card.submit} className="flex flex-col gap-4" noValidate>
          <FormError message={card.form.formError} />
          {children}
          {canEdit && (
            <div className="flex items-center gap-3">
              <button type="submit" className="btn btn-primary btn-sm" disabled={card.form.pending}>
                {card.form.pending ? tc("saving") : tc("save")}
              </button>
              {card.saved && <span className="text-sm text-success">{th("settings.saved")}</span>}
            </div>
          )}
        </form>
      )}
    </Section>
  );
}

/** Which HR notifications are sent, and how. */
export function AlertSettings({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("hrAlerts");
  const card = useSettingsCard<{ alerts: HrAlertSettings }>((s) => ({ alerts: s.alerts }));
  const alerts = card.values?.alerts;
  return (
    <Card card={card} title={t("title")} hint={t("hint")} canEdit={canEdit}>
      {alerts && (
        <div className="-mx-5 overflow-x-auto sm:-mx-6">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-y bg-surface-2/50 text-left text-xs font-semibold text-text-muted">
                <th className="px-5 py-2.5 sm:px-6">{t("notification")}</th>
                {CHANNELS.map((channel) => (
                  <th key={channel} className="px-2 py-2.5 text-center last:pr-5 sm:px-3">
                    {t(`channel.${channel}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {HR_ALERT_TYPES.map((type) => (
                <tr key={type}>
                  <td className="px-5 py-2.5 sm:px-6">
                    <span className="block font-semibold">{t(`type.${type}`)}</span>
                    <span className="block text-xs text-text-muted">{t(`who.${type}`)}</span>
                  </td>
                  {CHANNELS.map((channel) => (
                    <td key={channel} className="px-2 py-2.5 text-center last:pr-5 sm:px-3">
                      <input
                        type="checkbox"
                        className="h-5 w-5 accent-brand"
                        aria-label={`${t(`type.${type}`)}, ${t(`channel.${channel}`)}`}
                        disabled={!canEdit}
                        checked={alerts[type][channel]}
                        onChange={(e) => card.change({ alerts: { ...alerts, [type]: { ...alerts[type], [channel]: e.target.checked } } })}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-text-muted">{t("smsHint")}</p>
    </Card>
  );
}

/** How long photos and documents are kept. Full HR access, because what is past it is deleted for good. */
export function RetentionSettings({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("hrRetention");
  const card = useSettingsCard((s) => ({ photoRetentionDays: s.photoRetentionDays, documentRetentionYears: s.documentRetentionYears }));
  const v = card.values;
  const with_ = (choices: number[], value: number) => (choices.includes(value) ? choices : [...choices, value].sort((a, b) => a - b));
  return (
    <Card card={card} title={t("title")} hint={t("hint")} canEdit={canEdit}>
      {v && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field htmlFor="keep-photos" label={t("photos")} hint={t("photosHint")} error={card.form.errorFor("photoRetentionDays")}>
            <Select id="keep-photos" value={String(v.photoRetentionDays)} disabled={!canEdit} onChange={(days) => card.change({ ...v, photoRetentionDays: Number(days) })}>
              {with_(PHOTO_DAYS, v.photoRetentionDays).map((days) => (
                <option key={days} value={days}>
                  {days ? t("days", { count: days }) : t("forever")}
                </option>
              ))}
            </Select>
          </Field>
          <Field htmlFor="keep-documents" label={t("documents")} hint={t("documentsHint")} error={card.form.errorFor("documentRetentionYears")}>
            <Select id="keep-documents" value={String(v.documentRetentionYears)} disabled={!canEdit} onChange={(years) => card.change({ ...v, documentRetentionYears: Number(years) })}>
              {with_(DOCUMENT_YEARS, v.documentRetentionYears).map((years) => (
                <option key={years} value={years}>
                  {years ? t("years", { count: years }) : t("forever")}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      )}
      <p className="text-xs text-text-muted">{canEdit ? t("warning") : t("manageOnly")}</p>
    </Card>
  );
}

/** The text employees accept before they first use the time clock. */
export function PrivacySettings({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations("privacyNotice");
  const card = useSettingsCard((s) => ({ privacyNotice: s.privacyNotice }));
  const v = card.values;
  return (
    <Card card={card} title={t("title")} hint={t("settingsHint")} canEdit={canEdit}>
      {v && (
        <>
          <Field htmlFor="privacy-text" label={t("ownText")} hint={t("ownTextHint")} error={card.form.errorFor("privacyNotice")}>
            <Textarea id="privacy-text" rows={6} value={v.privacyNotice} disabled={!canEdit} onChange={(e) => card.change({ privacyNotice: e.target.value })} />
          </Field>
          {!v.privacyNotice.trim() && (
            <div className="rounded-xl border p-4">
              <p className="mb-2 text-xs font-semibold text-text-muted">{t("standard")}</p>
              <PrivacyText text="" photoDays={card.settings.data?.photoRetentionDays ?? 0} />
            </div>
          )}
        </>
      )}
    </Card>
  );
}
