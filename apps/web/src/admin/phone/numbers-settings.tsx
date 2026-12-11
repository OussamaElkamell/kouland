"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { NumberPlatformMode, PhoneNumber } from "@kouland/contracts";
import { Field, Icon, Input } from "@kouland/ui";
import { useLoad, useSubmit } from "@/admin/hooks";
import { Badge, ConfirmDialog, FormError, Modal, PlatformChip } from "@/admin/ui";
import { api } from "@/lib/api";

interface Values {
  number: string;
  label: string;
  isDefault: boolean;
  platformMode: NumberPlatformMode;
  platformIds: string[];
  platformPrompt: string;
}

const EMPTY: Values = { number: "", label: "", isDefault: false, platformMode: "MENU", platformIds: [], platformPrompt: "" };

/**
 * The workspace's phone numbers. Calls and texts to a number reach this workspace; a number can be for no platform
 * (the main line), one platform, or several (the caller chooses, or is recognised). Outgoing calls and texts show
 * the number of the customer's platform, else the default number.
 */
export function PhoneNumbersSettings({ numbers, onChanged, pbx = false }: { numbers: PhoneNumber[]; onChanged: () => Promise<void>; pbx?: boolean }) {
  const t = useTranslations("phoneSettings.numbers");
  const tc = useTranslations("common");
  const platforms = useLoad(() => api.platforms.list(), []);
  const form = useSubmit();
  const removal = useSubmit();
  const [editing, setEditing] = useState<PhoneNumber | "new" | null>(null);
  const [values, setValues] = useState<Values>(EMPTY);
  const [removing, setRemoving] = useState<PhoneNumber | null>(null);

  function open(row: PhoneNumber | "new") {
    setValues(
      row === "new"
        ? EMPTY
        : { number: row.number, label: row.label ?? "", isDefault: row.isDefault, platformMode: row.platformMode, platformIds: row.platforms.map((p) => p.id), platformPrompt: row.platformPrompt ?? "" },
    );
    setEditing(row);
  }

  function togglePlatform(id: string) {
    setValues((current) => ({
      ...current,
      platformIds: current.platformIds.includes(id) ? current.platformIds.filter((p) => p !== id) : [...current.platformIds, id],
    }));
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const saved = await form.submit(() => (editing === "new" ? api.phoneSettings.createNumber(values) : api.phoneSettings.updateNumber((editing as PhoneNumber).id, values)));
    if (!saved) return;
    setEditing(null);
    await onChanged();
  }

  async function remove() {
    if (!removing) return;
    const done = await removal.submit(async () => {
      await api.phoneSettings.removeNumber(removing.id);
      return true;
    });
    if (!done) return;
    setRemoving(null);
    await onChanged();
  }

  const describe = (row: PhoneNumber) =>
    row.platforms.length === 0 ? t("mainLine") : row.platforms.length === 1 ? t("onePlatform") : row.platformMode === "RECOGNIZE" ? t("recognize") : t("menu");

  return (
    <section className="card p-5 sm:p-6 lg:col-span-2">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-lg font-bold">{t("title")}</h2>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => open("new")}>
          <Icon name="plus" className="h-4 w-4" />
          {t("add")}
        </button>
      </div>
      <p className="mb-4 text-sm text-text-muted">{t(pbx ? "hintPbx" : "hint")}</p>

      {numbers.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-text-muted">{t("empty")}</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {numbers.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-4 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  <span className="tabular-nums">{row.number}</span>
                  {row.label && <span className="font-normal text-text-muted">· {row.label}</span>}
                  {row.isDefault && <Badge tone="brand">{t("default")}</Badge>}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-text-muted">
                  <span>{describe(row)}</span>
                  {row.platforms.map((platform) => (
                    <PlatformChip key={platform.id} platform={platform} size="sm" />
                  ))}
                </div>
              </div>
              <div className="flex gap-2">
                <button type="button" className="btn btn-outline btn-sm" onClick={() => open(row)}>
                  <Icon name="pencil" className="h-4 w-4" />
                  {tc("edit")}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemoving(row)} aria-label={`${tc("delete")} ${row.number}`}>
                  <Icon name="trash" className="h-4 w-4" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === "new" ? t("add") : t("edit")}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
              {tc("cancel")}
            </button>
            <button type="submit" form="phone-number-form" className="btn btn-primary" disabled={form.pending}>
              {form.pending ? tc("saving") : tc("save")}
            </button>
          </>
        }
      >
        <form id="phone-number-form" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <FormError message={form.formError} />
          <Field htmlFor="phone-number" label={t("number")} hint={t("numberHint")} error={form.errorFor("number")}>
            <Input
              id="phone-number"
              type="tel"
              placeholder="+13125550100"
              value={values.number}
              onChange={(e) => setValues({ ...values, number: e.target.value })}
              invalid={!!form.errorFor("number")}
            />
          </Field>
          <Field htmlFor="phone-number-label" label={t("label")} optionalLabel={tc("optional")} hint={t("labelHint")} error={form.errorFor("label")}>
            <Input id="phone-number-label" value={values.label} onChange={(e) => setValues({ ...values, label: e.target.value })} maxLength={80} />
          </Field>
          <fieldset className="flex flex-col gap-2">
            <legend className="field-label">{t("platforms")}</legend>
            <p className="field-hint -mt-1">{t("platformsHint")}</p>
            {(platforms.data ?? []).map((platform) => (
              <label key={platform.id} className="checkbox-row text-sm">
                <input type="checkbox" checked={values.platformIds.includes(platform.id)} onChange={() => togglePlatform(platform.id)} />
                {platform.name}
              </label>
            ))}
            {form.errorFor("platformIds") && <p className="field-error">{form.errorFor("platformIds")}</p>}
          </fieldset>
          {values.platformIds.length > 1 && (
            <fieldset className="flex flex-col gap-2 rounded-lg border p-3">
              <legend className="px-1 text-sm font-semibold">{t("modeTitle")}</legend>
              {(["MENU", "RECOGNIZE"] as const).map((mode) => (
                <label key={mode} className="flex items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name="platform-mode"
                    className="mt-1"
                    checked={values.platformMode === mode}
                    onChange={() => setValues({ ...values, platformMode: mode })}
                  />
                  <span>
                    <span className="font-semibold">{t(`mode.${mode}.title`)}</span>
                    <span className="block text-text-muted">{t(`mode.${mode}.body`)}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {pbx && values.platformIds.length > 1 && (
            <Field htmlFor="platform-prompt" label={t("platformPrompt")} optionalLabel={tc("optional")} hint={t("platformPromptHint")} error={form.errorFor("platformPrompt")}>
              <Input id="platform-prompt" placeholder="custom/platforms" value={values.platformPrompt} onChange={(e) => setValues({ ...values, platformPrompt: e.target.value })} invalid={!!form.errorFor("platformPrompt")} />
            </Field>
          )}
          <label className="checkbox-row text-sm">
            <input type="checkbox" checked={values.isDefault} onChange={(e) => setValues({ ...values, isDefault: e.target.checked })} />
            {t("makeDefault")}
          </label>
        </form>
      </Modal>

      <ConfirmDialog
        open={removing !== null}
        title={t("removeTitle")}
        body={removing ? t("removeBody", { number: removing.number }) : ""}
        confirmLabel={tc("delete")}
        pending={removal.pending}
        error={removal.formError}
        onConfirm={() => void remove()}
        onClose={() => setRemoving(null)}
      />
    </section>
  );
}
