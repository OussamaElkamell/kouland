"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { Field, Input } from "@kouland/ui";
import { CopyButton } from "@/admin/code-block";
import { PhoneMenuSettings } from "@/admin/phone/menu-settings";
import { PhoneNumbersSettings } from "@/admin/phone/numbers-settings";
import { PbxPromptsSettings, PbxStatus } from "@/admin/phone/pbx-settings";
import { useLoad, useSubmit } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import {
  Badge,
  ErrorNotice,
  FormError,
  LoadingRows,
  PageHeader,
} from "@/admin/ui";
import { api } from "@/lib/api";

/**
 * Administrators: the phone system (Twilio or FreePBX), this workspace's numbers, where unanswered calls go, and the
 * addresses to give Twilio.
 */
export default function PhoneSettingsPage() {
  const t = useTranslations("phoneSettings");
  const tc = useTranslations("common");
  const { isAdmin } = useCan();
  const settings = useLoad(() => api.phoneSettings.get(), []);
  const form = useSubmit();
  const [fallbackNumber, setFallbackNumber] = useState("");
  const [ringSeconds, setRingSeconds] = useState("20");
  const [recordCalls, setRecordCalls] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!settings.data) return;
    setFallbackNumber(settings.data.fallbackNumber ?? "");
    setRingSeconds(String(settings.data.ringSeconds));
    setRecordCalls(settings.data.recordCalls);
  }, [settings.data]);

  if (!isAdmin) return <ErrorNotice message={t("adminOnly")} />;
  if (settings.error)
    return (
      <ErrorNotice message={settings.error.message} onRetry={settings.reload} />
    );
  if (!settings.data) return <LoadingRows rows={5} />;
  const data = settings.data;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const next = await form.submit(() =>
      api.phoneSettings.update({
        fallbackNumber,
        ringSeconds: Number(ringSeconds),
        recordCalls,
      }),
    );
    if (next) {
      settings.setData(next);
      setSaved(true);
    }
  }

  const urls = [
    { label: t("voiceUrl"), hint: t("voiceUrlHint"), value: data.voiceUrl },
    { label: t("statusUrl"), hint: t("statusUrlHint"), value: data.statusUrl },
    { label: t("smsUrl"), hint: t("smsUrlHint"), value: data.smsUrl },
  ];

  return (
    <>
      <PageHeader title={t("title")} subtitle={settings.data?.provider === "freepbx" ? t("subtitleFreepbx") : t("subtitle")} />
      <div className="grid gap-6 lg:grid-cols-2">
        {data.provider === "freepbx" ? (
          <PbxStatus data={data} />
        ) : (
          <section className="card p-5 sm:p-6">
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <h2 className="font-display text-lg font-bold">
                {t(`provider.${data.provider}`)}
              </h2>
              <Badge tone={data.configured ? "success" : "warning"}>
                {data.configured ? t("connected") : t("notConnected")}
              </Badge>
            </div>
            {data.configured ? (
              <p className="text-sm">
                {data.numbers.length > 0
                  ? t("serverNumberSpare")
                  : t("companyNumber")}
                : <strong>{data.companyNumber}</strong>
              </p>
            ) : (
              <p className="text-sm text-text-muted">{t("notConnectedHint")}</p>
            )}
            <h3 className="mb-2 mt-5 font-display font-bold">
              {t("addresses")}
            </h3>
            <p className="mb-3 text-sm text-text-muted">{t("addressesHint")}</p>
            <dl className="flex flex-col gap-3">
              {urls.map((url) => (
                <div key={url.label}>
                  <dt className="field-label">{url.label}</dt>
                  <dd className="flex flex-wrap items-center gap-2">
                    <code className="break-all rounded-md bg-surface-2 px-2 py-1 text-xs">
                      {url.value}
                    </code>
                    <CopyButton text={url.value} />
                  </dd>
                  <p className="field-hint">{url.hint}</p>
                </div>
              ))}
            </dl>

            <div className="mt-6 border-t pt-5">
              <div className="mb-2 flex flex-wrap items-center gap-3">
                <h3 className="font-display font-bold">{t("browserTitle")}</h3>
                <Badge tone={data.browserCalls ? "success" : "neutral"}>
                  {data.browserCalls ? t("connected") : t("notConnected")}
                </Badge>
              </div>
              <p className="mb-3 text-sm text-text-muted">
                {data.browserCalls ? t("browserOnHint") : t("browserOffHint")}
              </p>
              <dl>
                <dt className="field-label">{t("browserVoiceUrl")}</dt>
                <dd className="flex flex-wrap items-center gap-2">
                  <code className="break-all rounded-md bg-surface-2 px-2 py-1 text-xs">
                    {data.browserVoiceUrl}
                  </code>
                  <CopyButton text={data.browserVoiceUrl} />
                </dd>
                <p className="field-hint">{t("browserVoiceUrlHint")}</p>
              </dl>
            </div>
          </section>
        )}

        <form
          onSubmit={onSubmit}
          className="card flex flex-col gap-4 p-5 sm:p-6"
          noValidate
        >
          <h2 className="font-display text-lg font-bold">{t("routing")}</h2>
          <p className="text-sm text-text-muted">{t("routingHint")}</p>
          {data.browserCalls && (
            <p className="text-sm text-text-muted">{t("routingBrowserHint")}</p>
          )}
          <FormError message={form.formError} />
          <Field
            htmlFor="fallback-number"
            label={t("fallbackNumber")}
            optionalLabel={tc("optional")}
            hint={t("fallbackNumberHint")}
            error={form.errorFor("fallbackNumber")}
          >
            <Input
              id="fallback-number"
              type="tel"
              placeholder="+19185550123"
              value={fallbackNumber}
              onChange={(e) => setFallbackNumber(e.target.value)}
              invalid={!!form.errorFor("fallbackNumber")}
            />
          </Field>
          <Field
            htmlFor="ring-seconds"
            label={t("ringSeconds")}
            hint={t("ringSecondsHint")}
            error={form.errorFor("ringSeconds")}
          >
            <Input
              id="ring-seconds"
              type="number"
              min={10}
              max={60}
              value={ringSeconds}
              onChange={(e) => setRingSeconds(e.target.value)}
              invalid={!!form.errorFor("ringSeconds")}
            />
          </Field>
          <div className="flex flex-col gap-1 border-t pt-4">
            <label className="checkbox-row text-sm font-semibold">
              <input
                type="checkbox"
                checked={recordCalls}
                onChange={(e) => setRecordCalls(e.target.checked)}
              />
              {t("recordCalls")}
            </label>
            <p className="field-hint">{t("recordCallsHint")}</p>
          </div>
          <div className="flex items-center justify-end gap-3">
            {saved && (
              <span className="text-sm text-success">{tc("saved")}</span>
            )}
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={form.pending}
            >
              {form.pending ? tc("saving") : tc("save")}
            </button>
          </div>
        </form>
        <PhoneNumbersSettings
          numbers={data.numbers}
          onChanged={settings.reload}
          pbx={data.provider === "freepbx"}
        />
        <PhoneMenuSettings settings={data} onSaved={settings.setData} />
        {data.provider === "freepbx" && (
          <PbxPromptsSettings settings={data} onSaved={settings.setData} />
        )}
      </div>
    </>
  );
}
