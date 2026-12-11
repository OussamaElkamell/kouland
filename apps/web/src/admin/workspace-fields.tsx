"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { Field, Input } from "@kouland/ui";

export interface WorkspaceValues {
  name: string;
  slug: string;
  legalName: string;
  timeZone: string;
  currency: string;
}

export const EMPTY_WORKSPACE: WorkspaceValues = { name: "", slug: "", legalName: "", timeZone: "America/Chicago", currency: "USD" };

export function workspaceValues(row: { name: string; slug: string; legalName: string | null; timeZone: string; currency: string }): WorkspaceValues {
  return { name: row.name, slug: row.slug, legalName: row.legalName ?? "", timeZone: row.timeZone, currency: row.currency };
}

/** Every time zone this browser knows, for the suggestions list. */
function timeZones(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
  try {
    return intl.supportedValuesOf?.("timeZone") ?? [];
  } catch {
    return [];
  }
}

/** A workspace's name, address, legal name, time zone and currency. */
export function WorkspaceFields({
  id,
  values,
  onChange,
  errorFor,
  slugOptional = false,
}: {
  id: string;
  values: WorkspaceValues;
  onChange: (values: WorkspaceValues) => void;
  errorFor: (field: string) => string | undefined;
  /** When creating: an empty address is made from the name. */
  slugOptional?: boolean;
}) {
  const t = useTranslations("workspaces");
  const tc = useTranslations("common");
  const zones = useMemo(timeZones, []);
  const set = (field: keyof WorkspaceValues) => (event: { target: { value: string } }) => onChange({ ...values, [field]: event.target.value });

  return (
    <>
      <Field htmlFor={`${id}-name`} label={t("name")} error={errorFor("name")}>
        <Input id={`${id}-name`} value={values.name} onChange={set("name")} invalid={!!errorFor("name")} maxLength={120} />
      </Field>
      <Field
        htmlFor={`${id}-slug`}
        label={t("slug")}
        hint={slugOptional ? t("slugHintNew") : t("slugHint")}
        optionalLabel={slugOptional ? tc("optional") : undefined}
        error={errorFor("slug")}
      >
        <Input id={`${id}-slug`} value={values.slug} onChange={set("slug")} invalid={!!errorFor("slug")} maxLength={40} autoCapitalize="none" spellCheck={false} />
      </Field>
      <Field htmlFor={`${id}-legal`} label={t("legalName")} hint={t("legalNameHint")} optionalLabel={tc("optional")} error={errorFor("legalName")}>
        <Input id={`${id}-legal`} value={values.legalName} onChange={set("legalName")} invalid={!!errorFor("legalName")} maxLength={200} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field htmlFor={`${id}-tz`} label={t("timeZone")} error={errorFor("timeZone")}>
          <Input id={`${id}-tz`} list={`${id}-zones`} value={values.timeZone} onChange={set("timeZone")} invalid={!!errorFor("timeZone")} />
          <datalist id={`${id}-zones`}>
            {zones.map((zone) => (
              <option key={zone} value={zone} />
            ))}
          </datalist>
        </Field>
        <Field htmlFor={`${id}-currency`} label={t("currency")} hint={t("currencyHint")} error={errorFor("currency")}>
          <Input id={`${id}-currency`} value={values.currency} onChange={set("currency")} invalid={!!errorFor("currency")} maxLength={3} autoCapitalize="characters" />
        </Field>
      </div>
    </>
  );
}
