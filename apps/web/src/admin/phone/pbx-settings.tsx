"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { PhonePrompts, PhoneSettings } from "@kouland/contracts";
import { Field, Input } from "@kouland/ui";
import { CodeBlock, CopyButton } from "@/admin/code-block";
import { useSubmit } from "@/admin/hooks";
import { Badge, FormError } from "@/admin/ui";
import { api } from "@/lib/api";

const PROMPTS = ["recorded", "menu", "hold", "voicemail", "thanks", "nobody", "invalid"] as const satisfies ReadonlyArray<keyof PhonePrompts>;

/** FreePBX: whether the CRM is connected to the PBX, and what to set up there (dialplan, trunk, extensions). */
export function PbxStatus({ data }: { data: PhoneSettings }) {
  const t = useTranslations("phoneSettings.pbx");
  const ts = useTranslations("phoneSettings");
  const pbx = data.pbx;
  const app = pbx?.app ?? "kouland-crm";
  // Never translated: Asterisk configuration.
  const dialplan = [`[kouland-crm-in]`, `exten => s,1,NoOp(Kouland CRM)`, ` same => n,Stasis(${app},in,\${FROM_DID})`, ` same => n,Hangup()`].join("\n");
  const status = !pbx?.configured ? "notConfigured" : pbx.connected ? "connected" : "disconnected";

  return (
    <section className="card p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="font-display text-lg font-bold">{ts("provider.freepbx")}</h2>
        <Badge tone={status === "connected" ? "success" : status === "disconnected" ? "error" : "warning"}>{t(`status.${status}`)}</Badge>
      </div>
      <p className="text-sm text-text-muted">{t(`statusHint.${status}`)}</p>

      <h3 className="mb-2 mt-5 font-display font-bold">{t("setupTitle")}</h3>
      <ol className="mb-4 flex list-decimal flex-col gap-2 pl-5 text-sm text-text-muted">
        <li>{t("setup.ari", { app })}</li>
        <li>{t("setup.dialplan")}</li>
        <li>{t("setup.route")}</li>
        <li>{t("setup.trunk")}</li>
        <li>{t("setup.extensions")}</li>
      </ol>
      <CodeBlock label="extensions_custom.conf" code={dialplan} />
      <p className="field-hint mt-2">{t("routeTarget")}: <code>kouland-crm-in,s,1</code></p>

      <div className="mt-6 border-t pt-5">
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <h3 className="font-display font-bold">{ts("browserTitle")}</h3>
          <Badge tone={data.browserCalls ? "success" : "neutral"}>{data.browserCalls ? ts("connected") : ts("notConnected")}</Badge>
        </div>
        <p className="text-sm text-text-muted">{data.browserCalls ? t("browserOn") : t("browserOff")}</p>
      </div>

      <div className="mt-6 border-t pt-5">
        <h3 className="mb-2 font-display font-bold">{t("smsTitle")}</h3>
        <p className="mb-3 text-sm text-text-muted">{t("smsHint")}</p>
        <dl>
          <dt className="field-label">{ts("smsUrl")}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <code className="break-all rounded-md bg-surface-2 px-2 py-1 text-xs">{data.smsUrl}</code>
            <CopyButton text={data.smsUrl} />
          </dd>
        </dl>
      </div>
    </section>
  );
}

/**
 * FreePBX plays recordings, not text: which System Recording plays for each message. Empty: Asterisk's own English
 * message where there is one; the department menu and the recording notice need a recording.
 */
export function PbxPromptsSettings({ settings, onSaved }: { settings: PhoneSettings; onSaved: (next: PhoneSettings) => void }) {
  const t = useTranslations("phoneSettings.prompts");
  const tc = useTranslations("common");
  const form = useSubmit();
  const [values, setValues] = useState<Record<keyof PhonePrompts, string>>(() => toValues(settings.prompts));
  const [saved, setSaved] = useState(false);

  useEffect(() => setValues(toValues(settings.prompts)), [settings.prompts]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const next = await form.submit(() =>
      api.phoneSettings.update({ fallbackNumber: settings.fallbackNumber ?? "", ringSeconds: settings.ringSeconds, prompts: values }),
    );
    if (next) {
      onSaved(next);
      setSaved(true);
    }
  }

  return (
    <form onSubmit={onSubmit} className="card flex flex-col gap-4 p-5 sm:p-6 lg:col-span-2" noValidate>
      <div>
        <h2 className="font-display text-lg font-bold">{t("title")}</h2>
        <p className="mt-1 text-sm text-text-muted">{t("hint")}</p>
      </div>
      <FormError message={form.formError} />
      <div className="grid gap-4 sm:grid-cols-2">
        {PROMPTS.map((key) => (
          <Field key={key} htmlFor={`prompt-${key}`} label={t(`${key}.label`)} optionalLabel={tc("optional")} hint={t(`${key}.hint`)} error={form.errorFor(`prompts.${key}`)}>
            <Input
              id={`prompt-${key}`}
              placeholder={t(`${key}.placeholder`)}
              value={values[key]}
              onChange={(e) => setValues({ ...values, [key]: e.target.value })}
              invalid={!!form.errorFor(`prompts.${key}`)}
            />
          </Field>
        ))}
      </div>
      <div className="flex items-center justify-end gap-3">
        {saved && <span className="text-sm text-success">{tc("saved")}</span>}
        <button type="submit" className="btn btn-primary btn-sm" disabled={form.pending}>
          {form.pending ? tc("saving") : tc("save")}
        </button>
      </div>
    </form>
  );
}

function toValues(prompts: PhonePrompts): Record<keyof PhonePrompts, string> {
  return Object.fromEntries(PROMPTS.map((key) => [key, prompts[key] ?? ""])) as Record<keyof PhonePrompts, string>;
}
