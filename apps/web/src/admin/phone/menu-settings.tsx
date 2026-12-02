"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { MENU_LANGUAGES, type MenuLanguage, type PhoneSettings } from "@kouland/contracts";
import { Field, Icon, Input, Textarea } from "@kouland/ui";
import { useLoad, useSubmit } from "@/admin/hooks";
import { FormError, Select } from "@/admin/ui";
import { api } from "@/lib/api";

const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

/** How each option is read to callers (the API says the same words): shown as a preview. */
const OPTION_WORDS: Record<MenuLanguage, (label: string, digit: string) => string> = {
  en: (label, digit) => `For ${label}, press ${digit}.`,
  fr: (label, digit) => `Pour ${label}, tapez ${digit}.`,
  es: (label, digit) => `Para ${label}, marque ${digit}.`,
};

interface OptionRow {
  digit: string;
  label: string;
  /** A department id, or "number" for a fixed phone number. */
  target: string;
  number: string;
}

interface MenuValues {
  enabled: boolean;
  language: MenuLanguage;
  greeting: string;
  options: OptionRow[];
  voicemail: boolean;
  voicemailPrompt: string;
}

function fromSettings(menu: PhoneSettings["menu"]): MenuValues {
  return {
    enabled: menu.enabled,
    language: menu.language,
    greeting: menu.greeting,
    options: menu.options.map((o) => ({ digit: o.digit, label: o.label, target: o.departmentId ?? "number", number: o.number ?? "" })),
    voicemail: menu.voicemail,
    voicemailPrompt: menu.voicemailPrompt,
  };
}

/**
 * Administrators: what callers hear first (a greeting, then "For Sales, press 1…"), where each key sends the call,
 * and voicemail when nobody answers.
 */
export function PhoneMenuSettings({ settings, onSaved }: { settings: PhoneSettings; onSaved: (next: PhoneSettings) => void }) {
  const t = useTranslations("phoneSettings.menu");
  const tc = useTranslations("common");
  const departments = useLoad(() => api.departments.list(), []);
  const form = useSubmit();
  const [values, setValues] = useState<MenuValues>(() => fromSettings(settings.menu));
  const [saved, setSaved] = useState(false);

  useEffect(() => setValues(fromSettings(settings.menu)), [settings.menu]);

  const set = <K extends keyof MenuValues>(key: K, value: MenuValues[K]) => {
    setSaved(false);
    setValues((current) => ({ ...current, [key]: value }));
  };
  const setOption = (index: number, patch: Partial<OptionRow>) =>
    set(
      "options",
      values.options.map((option, i) => (i === index ? { ...option, ...patch } : option)),
    );
  const departmentName = (id: string) => departments.data?.find((d) => d.id === id)?.name ?? "";

  function addOption() {
    const digit = DIGITS.find((d) => !values.options.some((o) => o.digit === d));
    if (!digit) return;
    const department = departments.data?.find((d) => !values.options.some((o) => o.target === d.id));
    set("options", [...values.options, { digit, label: department?.name ?? "", target: department?.id ?? "number", number: "" }]);
  }

  function chooseTarget(index: number, target: string) {
    const option = values.options[index]!;
    // The label follows the department unless it was changed by hand.
    const followsName = !option.label || option.label === departmentName(option.target);
    setOption(index, { target, ...(followsName && target !== "number" ? { label: departmentName(target) } : {}) });
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const next = await form.submit(() =>
      api.phoneSettings.update({
        fallbackNumber: settings.fallbackNumber,
        ringSeconds: settings.ringSeconds,
        menu: {
          enabled: values.enabled,
          language: values.language,
          greeting: values.greeting,
          voicemail: values.voicemail,
          voicemailPrompt: values.voicemailPrompt,
          options: values.options.map((o) => ({
            digit: o.digit,
            label: o.label,
            departmentId: o.target === "number" ? null : o.target,
            number: o.target === "number" ? o.number : null,
          })),
        },
      }),
    );
    if (next) {
      onSaved(next);
      setSaved(true);
    }
  }

  const preview = [values.greeting, ...values.options.filter((o) => o.label.trim()).map((o) => OPTION_WORDS[values.language](o.label.trim(), o.digit))]
    .filter(Boolean)
    .join(" ");

  return (
    <form onSubmit={onSubmit} className="card flex flex-col gap-4 p-5 sm:p-6 lg:col-span-2" noValidate>
      <div>
        <h2 className="font-display text-lg font-bold">{t("title")}</h2>
        <p className="mt-1 text-sm text-text-muted">{t("hint")}</p>
      </div>
      <FormError message={form.formError} />

      <label className="checkbox-row text-sm font-semibold">
        <input type="checkbox" checked={values.enabled} onChange={(e) => set("enabled", e.target.checked)} />
        {t("enabled")}
      </label>

      <div className="grid gap-4 sm:grid-cols-[12rem,1fr]">
        <Field htmlFor="menu-language" label={t("language")} hint={t("languageHint")}>
          <Select id="menu-language" value={values.language} onChange={(value) => set("language", value as MenuLanguage)}>
            {MENU_LANGUAGES.map((language) => (
              <option key={language} value={language}>
                {t(`languages.${language}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field htmlFor="menu-greeting" label={t("greeting")} optionalLabel={tc("optional")} hint={t("greetingHint")} error={form.errorFor("menu.greeting")}>
          <Textarea id="menu-greeting" rows={2} maxLength={400} placeholder={t("greetingPlaceholder")} value={values.greeting} onChange={(e) => set("greeting", e.target.value)} />
        </Field>
      </div>

      <div>
        <p className="field-label">{t("options")}</p>
        <p className="field-hint mb-3">{t("optionsHint")}</p>
        {form.errorFor("menu.options") && <p className="field-error mb-2">{form.errorFor("menu.options") === "required" ? t("optionsRequired") : t("optionsInvalid")}</p>}
        {values.options.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-3 text-sm text-text-muted">{t("noOptions")}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {values.options.map((option, index) => (
              <li key={index} className="grid items-start gap-2 rounded-lg border p-3 sm:grid-cols-[5.5rem,1fr,1fr,auto]">
                <Field htmlFor={`option-digit-${index}`} label={t("key")}>
                  <Select id={`option-digit-${index}`} value={option.digit} onChange={(value) => setOption(index, { digit: value })}>
                    {DIGITS.filter((d) => d === option.digit || !values.options.some((o) => o.digit === d)).map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field htmlFor={`option-target-${index}`} label={t("sendTo")} error={form.errorFor(`menu.options.${index}.departmentId`) ? t("targetRequired") : undefined}>
                  <Select id={`option-target-${index}`} value={option.target} onChange={(value) => chooseTarget(index, value)}>
                    {(departments.data ?? []).map((department) => (
                      <option key={department.id} value={department.id}>
                        {department.name}
                      </option>
                    ))}
                    <option value="number">{t("aNumber")}</option>
                  </Select>
                  {option.target === "number" && (
                    <Input
                      id={`option-number-${index}`}
                      type="tel"
                      className="mt-2"
                      placeholder="+19185550123"
                      aria-label={t("number")}
                      value={option.number}
                      onChange={(e) => setOption(index, { number: e.target.value })}
                      invalid={!!form.errorFor(`menu.options.${index}.number`)}
                    />
                  )}
                </Field>
                <Field htmlFor={`option-label-${index}`} label={t("label")} hint={t("labelHint")} error={form.errorFor(`menu.options.${index}.label`)}>
                  <Input id={`option-label-${index}`} maxLength={60} value={option.label} onChange={(e) => setOption(index, { label: e.target.value })} invalid={!!form.errorFor(`menu.options.${index}.label`)} />
                </Field>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm mt-6 justify-self-end"
                  onClick={() => set("options", values.options.filter((_, i) => i !== index))}
                  aria-label={t("remove", { key: option.digit })}
                >
                  <Icon name="close" className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <button type="button" className="btn btn-ghost btn-sm mt-3 border" onClick={addOption} disabled={values.options.length >= DIGITS.length}>
          <Icon name="plus" className="h-4 w-4" />
          {t("addOption")}
        </button>
        {departments.data?.length === 0 && <p className="field-hint mt-2">{t("noDepartments")}</p>}
      </div>

      {preview && (
        <div className="rounded-lg bg-surface-2 px-4 py-3">
          <p className="eyebrow mb-1">{t("preview")}</p>
          <p className="text-sm">“{preview}”</p>
        </div>
      )}

      <div className="flex flex-col gap-3 border-t pt-4">
        <label className="checkbox-row text-sm font-semibold">
          <input type="checkbox" checked={values.voicemail} onChange={(e) => set("voicemail", e.target.checked)} />
          {t("voicemail")}
        </label>
        <p className="field-hint -mt-2">{t("voicemailHint")}</p>
        {values.voicemail && (
          <Field htmlFor="voicemail-prompt" label={t("voicemailPrompt")} optionalLabel={tc("optional")} hint={t("voicemailPromptHint")} error={form.errorFor("menu.voicemailPrompt")}>
            <Textarea id="voicemail-prompt" rows={2} maxLength={300} value={values.voicemailPrompt} onChange={(e) => set("voicemailPrompt", e.target.value)} />
          </Field>
        )}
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
