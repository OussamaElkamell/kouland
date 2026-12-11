"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { WEBSITE_OTHER_PLATFORM } from "@kouland/contracts";
import { Field } from "@kouland/ui";
import { api } from "@/lib/api";

/**
 * "Which platform is this about?" on the website's forms. Required: the request goes to the business that runs the
 * chosen platform, and "Other" to the main one. The platforms come from the CRM, so a new one appears without a
 * code change.
 */
export function WebsitePlatformSelect({
  id,
  value,
  onChange,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  invalid: boolean;
}) {
  const t = useTranslations("websitePlatform");
  const [platforms, setPlatforms] = useState<Array<{ id: string; name: string }>>([]);

  useEffect(() => {
    api.support
      .platforms()
      .then(setPlatforms)
      .catch(() => setPlatforms([]));
  }, []);

  return (
    <Field htmlFor={id} label={t("label")} error={invalid ? t("error") : undefined}>
      <select
        id={id}
        name="platformId"
        className={`select ${invalid ? "has-error" : ""}`}
        value={value}
        required
        aria-invalid={invalid || undefined}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="" disabled>
          {t("choose")}
        </option>
        {platforms.map((platform) => (
          <option key={platform.id} value={platform.id}>
            {platform.name}
          </option>
        ))}
        <option value={WEBSITE_OTHER_PLATFORM}>{t("other")}</option>
      </select>
    </Field>
  );
}
