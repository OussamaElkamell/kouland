"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { useSubmit } from "@/admin/hooks";
import { useCan, useSession } from "@/admin/session";
import { ErrorNotice, FormError, PageHeader } from "@/admin/ui";
import { WorkspaceFields, workspaceValues } from "@/admin/workspace-fields";
import { api } from "@/lib/api";

/** Administrators: this workspace's name, address, legal name, time zone and currency. */
export default function WorkspaceSettingsPage() {
  const t = useTranslations("workspaces");
  const tc = useTranslations("common");
  const { isAdmin } = useCan();
  const { user, refresh } = useSession();
  const form = useSubmit();
  const [values, setValues] = useState(() => workspaceValues(user.workspace));
  const [saved, setSaved] = useState(false);

  if (!isAdmin) return <ErrorNotice message={t("adminOnly")} />;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSaved(false);
    const result = await form.submit(() => api.workspace.update(values));
    if (!result) return;
    setValues(workspaceValues(result));
    setSaved(true);
    await refresh();
  }

  return (
    <>
      <PageHeader title={t("settingsTitle")} subtitle={t("settingsSubtitle")} />
      <form onSubmit={onSubmit} className="card flex max-w-2xl flex-col gap-4 p-6" noValidate>
        <FormError message={form.formError} />
        <WorkspaceFields id="ws-settings" values={values} onChange={setValues} errorFor={form.errorFor} />
        <div className="flex items-center justify-end gap-3">
          {saved && <span className="text-sm text-success">{tc("saved")}</span>}
          <button type="submit" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </div>
      </form>
    </>
  );
}
