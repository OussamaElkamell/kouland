"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ONBOARDING_STEPS, type OnboardingStep } from "@kouland/contracts";
import { Icon, type IconName } from "@kouland/ui";
import { useSubmit } from "@/admin/hooks";
import { useCan, useSession } from "@/admin/session";
import { ErrorNotice, FormError, PageHeader } from "@/admin/ui";
import { WorkspaceFields, workspaceValues } from "@/admin/workspace-fields";
import { api } from "@/lib/api";

/** Where each setup step is done; `details` is done on this page. */
const STEP_PAGES: Record<Exclude<OnboardingStep, "details">, string> = {
  platforms: "/admin/settings/platforms",
  departments: "/admin/settings/departments",
  team: "/admin/settings/users",
  phone: "/admin/settings/phone",
  emails: "/admin/settings/emails",
};

const STEP_ICONS: Record<OnboardingStep, IconName> = {
  details: "building",
  platforms: "globe",
  departments: "briefcase",
  team: "users",
  phone: "phone",
  emails: "mail",
};

/**
 * First-time setup of a workspace, for its administrators: its details, then its platforms, departments, team, phone
 * and shared inboxes. Each step can be done or skipped, and the setup resumed later from the banner.
 */
export default function SetupPage() {
  const t = useTranslations("setup");
  const tc = useTranslations("common");
  const { isAdmin } = useCan();
  const { user, refresh } = useSession();
  const step = useSubmit();
  const details = useSubmit();
  const [values, setValues] = useState(() => workspaceValues(user.workspace));

  if (!isAdmin) return <ErrorNotice message={t("adminOnly")} />;

  const left = user.workspace.onboardingLeft;
  const current = ONBOARDING_STEPS.find((s) => left.includes(s)) ?? null;

  async function complete(which: OnboardingStep) {
    const done = await step.submit(() => api.workspace.completeStep(which));
    if (done) await refresh();
  }

  async function saveDetails(event: FormEvent) {
    event.preventDefault();
    const saved = await details.submit(() => api.workspace.update(values));
    if (saved) await complete("details");
  }

  return (
    <>
      <PageHeader title={t("title", { name: user.workspace.name })} subtitle={t("subtitle")} />
      <FormError message={step.formError} />

      {current === null ? (
        <div className="card flex flex-col items-start gap-3 p-6">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-success-bg text-success">
            <Icon name="check" className="h-5 w-5" />
          </span>
          <p className="font-display text-lg font-bold">{t("finishedTitle")}</p>
          <p className="text-sm text-text-muted">{t("finishedBody")}</p>
          <Link href="/admin" className="btn btn-primary btn-sm">
            {t("toDashboard")}
          </Link>
        </div>
      ) : (
        <ol className="flex flex-col gap-3">
          {ONBOARDING_STEPS.map((s, index) => {
            const done = !left.includes(s);
            const active = s === current;
            return (
              <li key={s} className={`card p-5 ${active ? "border-brand/50" : ""} ${done ? "opacity-70" : ""}`}>
                <div className="flex items-start gap-4">
                  <span
                    className={`flex h-9 w-9 flex-none items-center justify-center rounded-full text-sm font-bold ${
                      done ? "bg-success-bg text-success" : active ? "gradient-brand text-on-brand" : "bg-surface-2 text-text-muted"
                    }`}
                    aria-hidden="true"
                  >
                    {done ? <Icon name="check" className="h-4 w-4" /> : index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 font-semibold">
                      <Icon name={STEP_ICONS[s]} className="h-4 w-4 text-text-muted" />
                      {t(`steps.${s}.title`)}
                      {done && <span className="sr-only">{t("doneLabel")}</span>}
                    </p>
                    <p className="mt-1 text-sm text-text-muted">{t(`steps.${s}.body`)}</p>

                    {active && s === "details" && (
                      <form onSubmit={saveDetails} className="mt-4 flex max-w-2xl flex-col gap-4" noValidate>
                        <FormError message={details.formError} />
                        <WorkspaceFields id="setup" values={values} onChange={setValues} errorFor={details.errorFor} />
                        <div className="flex flex-wrap gap-2">
                          <button type="submit" className="btn btn-primary btn-sm" disabled={details.pending || step.pending}>
                            {details.pending ? tc("saving") : t("saveContinue")}
                          </button>
                        </div>
                      </form>
                    )}

                    {active && s !== "details" && (
                      <div className="mt-4 flex flex-wrap gap-2">
                        <Link href={STEP_PAGES[s]} className="btn btn-primary btn-sm">
                          {t("open")}
                          <Icon name="arrow" className="h-4 w-4" />
                        </Link>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => void complete(s)} disabled={step.pending}>
                          {t("markDone")}
                        </button>
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void complete(s)} disabled={step.pending}>
                          {t("skip")}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}
