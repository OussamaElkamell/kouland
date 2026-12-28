"use client";

import { Suspense, useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import type { GithubInstallation } from "@kouland/contracts";
import { Field, Icon, Input } from "@kouland/ui";
import { CopyButton } from "@/admin/code-block";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { Badge, ConfirmDialog, EmptyState, ErrorNotice, FormError, LoadingRows, Modal, PageHeader } from "@/admin/ui";
import { api } from "@/lib/api";

/** Administrators: set up Kouland's GitHub App, connect organizations to it, and read the record of GitHub actions. */
export default function GithubSettingsPage() {
  return (
    <Suspense fallback={<LoadingRows rows={6} />}>
      <GithubSettings />
    </Suspense>
  );
}

function GithubSettings() {
  const t = useTranslations("githubSettings");
  const params = useSearchParams();
  const { isAdmin } = useCan();
  const format = useFormat();
  const connection = useLoad(() => (isAdmin ? api.github.connection() : Promise.resolve(undefined)), [isAdmin]);
  const action = useSubmit();
  const [notice, setNotice] = useState<{ tone: string; text: string } | null>(null);
  const [removing, setRemoving] = useState<GithubInstallation | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  const [removingApp, setRemovingApp] = useState(false);

  // Back from GitHub, once: after the App was created (keep it), or after an installation (add it to this workspace).
  const returned = useRef(false);
  useEffect(() => {
    if (!isAdmin || returned.current) return;
    returned.current = true;
    const installation = Number(params.get("installation_id"));
    const setupAction = params.get("setup_action");
    const code = params.get("app_code");
    const state = params.get("app_state");
    window.history.replaceState(null, "", window.location.pathname);
    if (code && state) {
      setNotice({ tone: "bg-surface-2", text: t("creatingApp") });
      const finish = async () => {
        await api.github.finishApp({ code, state });
        return true;
      };
      void action.submit(finish).then((ok) => {
        setNotice(ok ? { tone: "bg-success/10", text: t("appCreated") } : null);
        void connection.reload();
      });
      return;
    }
    if (setupAction === "request") {
      setNotice({ tone: "bg-info/10", text: t("requested") });
      return;
    }
    if (!installation) return;
    setNotice({ tone: "bg-surface-2", text: t("claiming") });
    void action.submit(() => api.github.claim(installation)).then((added) => {
      setNotice(added ? { tone: "bg-success/10", text: t("claimed", { name: `@${added.login}` }) } : null);
      void connection.reload();
    });
    // Only when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  if (!isAdmin) return <ErrorNotice message={t("adminOnly")} />;
  if (connection.error) return <ErrorNotice message={connection.error.message} onRetry={connection.reload} />;
  if (!connection.data) return <LoadingRows rows={6} />;
  const { setup, installations, unclaimed, actions } = connection.data;

  async function run(work: () => Promise<unknown>, done?: string) {
    setNotice(null);
    const ok = await action.submit(async () => {
      await work();
      return true;
    });
    if (ok && done) setNotice({ tone: "bg-success/10", text: done });
    await connection.reload();
    return ok;
  }

  return (
    <>
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          setup.configured && (
            <>
              <button type="button" className="btn btn-ghost btn-sm" disabled={action.pending} onClick={() => void run(() => api.github.refresh(), t("refreshed"))}>
                {t("refresh")}
              </button>
              <a href={api.github.installUrl()} className="btn btn-primary btn-sm">
                <Icon name="plus" className="h-4 w-4" />
                {t("add")}
              </a>
            </>
          )
        }
      />
      {notice && <p className={`mb-4 rounded-lg px-4 py-3 text-sm ${notice.tone}`}>{notice.text}</p>}
      {action.formError && (
        <div className="mb-4">
          <ErrorNotice message={action.formError} />
        </div>
      )}
      {!setup.configured && (
        <div className="card mb-6 flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="min-w-0 max-w-2xl flex-1 basis-72">
            <h2 className="font-display font-bold">{t("notConfigured")}</h2>
            <p className="mt-1 text-sm text-text-muted">{setup.canRegister ? t("notConfiguredBody") : t("needsKey")}</p>
          </div>
          {setup.canRegister && (
            <button type="button" className="btn btn-primary" disabled={action.pending} onClick={() => setSettingUp(true)}>
              {t("setUp")}
            </button>
          )}
        </div>
      )}
      {setup.configured && !setup.webhook && <p className="mb-4 rounded-lg bg-warning/10 px-4 py-3 text-sm">{setup.source === "CRM" ? t("webhookOffLocal") : t("webhookOff")}</p>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="flex flex-col gap-6">
          <div className="card overflow-hidden">
            <h2 className="border-b px-5 py-3 font-display font-bold">{t("orgs")}</h2>
            {installations.length === 0 ? (
              <EmptyState icon="code" title={t("none")} body={setup.configured ? t("noneBody") : t("noneBeforeSetup")} />
            ) : (
              <ul className="divide-y">
                {installations.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                    {item.avatarUrl ? (
                      // GitHub's avatar: a small external image, not worth next/image's remote setup.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={item.avatarUrl} alt="" width={36} height={36} className="h-9 w-9 flex-none rounded-lg border" />
                    ) : (
                      <span className="flex h-9 w-9 flex-none items-center justify-center rounded-lg border">
                        <Icon name="code" className="h-5 w-5 text-text-faint" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-semibold">
                        @{item.login}
                        <Badge tone="neutral">{item.accountType === "Organization" ? t("organization") : t("personal")}</Badge>
                        {item.suspended && <Badge tone="warning">{t("suspended")}</Badge>}
                      </p>
                      <p className="text-xs text-text-faint">{format.date(item.createdAt)}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <a href={item.settingsUrl} target="_blank" rel="noreferrer" className="btn btn-outline btn-sm">
                        {t("manageOnGithub")}
                      </a>
                      <button type="button" className="btn btn-ghost btn-sm text-error" onClick={() => setRemoving(item)}>
                        {t("remove")}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {unclaimed.length > 0 && (
            <div className="card p-5">
              <h2 className="font-display font-bold">{t("unclaimed")}</h2>
              <p className="mt-1 text-sm text-text-muted">{t("unclaimedHint")}</p>
              <ul className="mt-3 divide-y">
                {unclaimed.map((item) => (
                  <li key={item.installationId} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <span className="font-semibold">
                      @{item.login} <span className="text-xs font-normal text-text-faint">{item.accountType === "Organization" ? t("organization") : t("personal")}</span>
                    </span>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={action.pending}
                      onClick={() => void run(() => api.github.claim(item.installationId), t("claimed", { name: `@${item.login}` }))}
                    >
                      {t("claim")}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="card p-5">
            <h2 className="font-display font-bold">{t("record")}</h2>
            <p className="mt-1 text-sm text-text-muted">{t("recordHint")}</p>
            {actions.length === 0 ? (
              <p className="mt-3 text-sm text-text-faint">{t("recordEmpty")}</p>
            ) : (
              <ul className="mt-3 divide-y text-sm">
                {actions.map((item) => (
                  <li key={item.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2">
                    <span>{/* Message keys cannot contain dots: "repository.created" is action.repository_created. */}
                      {t.has(`action.${item.action.replace(".", "_")}`) ? t(`action.${item.action.replace(".", "_")}`, { target: item.target }) : `${item.action} ${item.target}`}</span>
                    <span className="text-text-faint">
                      {item.by?.name ?? t("byGithub")} · {format.dateTime(item.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <aside className="flex flex-col gap-4">
          <div className="card p-5 text-sm">
            <h2 className="font-display font-bold">{t("createOrg")}</h2>
            <p className="mt-1 text-text-muted">{t("createOrgHint")}</p>
            <a href="https://github.com/account/organizations/new" target="_blank" rel="noreferrer" className="btn btn-outline btn-sm mt-3">
              {t("createOrg")}
            </a>
          </div>
          {setup.source === "CRM" ? (
            <div className="card p-5 text-sm">
              <h2 className="font-display font-bold">{t("appPage")}</h2>
              <p className="mt-1 text-text-muted">{t("appHint")}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {setup.appSettingsUrl && (
                  <a href={setup.appSettingsUrl} target="_blank" rel="noreferrer" className="btn btn-outline btn-sm">
                    {t("appSettings")}
                  </a>
                )}
                <button type="button" className="btn btn-ghost btn-sm text-error" onClick={() => setRemovingApp(true)}>
                  {t("removeApp")}
                </button>
              </div>
            </div>
          ) : (
            <details className="card p-5 text-sm">
              <summary className="cursor-pointer font-semibold">{setup.configured ? t("setupTitle") : t("manualTitle")}</summary>
              <p className="mt-3 text-text-muted">{setup.configured ? t("setupHint") : t("manualHint")}</p>
              <dl className="mt-3 flex flex-col gap-3">
                {[
                  { label: t("webhookUrl"), value: setup.webhookUrl },
                  { label: t("setupUrl"), value: setup.setupUrl },
                ].map((row) => (
                  <div key={row.label}>
                    <dt className="field-label">{row.label}</dt>
                    <dd className="flex flex-wrap items-center gap-2">
                      <code className="break-all rounded-md bg-surface-2 px-2 py-1 text-xs">{row.value}</code>
                      <CopyButton text={row.value} />
                    </dd>
                  </div>
                ))}
                <div>
                  <dt className="field-label">{t("permissionsTitle")}</dt>
                  <dd className="text-text-muted">{t("permissions")}</dd>
                </div>
                {setup.appUrl && (
                  <div>
                    <dt className="field-label">{t("appPage")}</dt>
                    <dd>
                      <a href={setup.appUrl} target="_blank" rel="noreferrer" className="break-all text-brand-text underline">
                        {setup.appUrl}
                      </a>
                    </dd>
                  </div>
                )}
              </dl>
            </details>
          )}
        </aside>
      </div>

      {settingUp && <SetUpGithub onClose={() => setSettingUp(false)} />}

      <ConfirmDialog
        open={removingApp}
        title={t("removeAppTitle")}
        body={t("removeAppBody")}
        confirmLabel={t("removeApp")}
        pending={action.pending}
        error={action.formError}
        onClose={() => setRemovingApp(false)}
        onConfirm={() => void run(() => api.github.removeApp(), t("appRemoved")).then((ok) => ok && setRemovingApp(false))}
      />

      <ConfirmDialog
        open={removing !== null}
        title={t("removeTitle", { name: `@${removing?.login ?? ""}` })}
        body={t("removeBody")}
        confirmLabel={t("remove")}
        pending={action.pending}
        error={action.formError}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          const target = removing;
          if (!target) return;
          void run(() => api.github.removeInstallation(target.id)).then((ok) => ok && setRemoving(null));
        }}
      />
    </>
  );
}

/** Chooses which GitHub account will own the App, then sends the browser to GitHub with the App filled in. */
function SetUpGithub({ onClose }: { onClose: () => void }) {
  const t = useTranslations("githubSettings");
  const tc = useTranslations("common");
  const form = useSubmit();
  const [owner, setOwner] = useState<"organization" | "personal">("organization");
  const [organization, setOrganization] = useState("");
  const [leaving, setLeaving] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const start = await form.submit(() => api.github.startApp({ organization: owner === "organization" ? organization : "" }));
    if (!start) return;
    setLeaving(true);
    // GitHub takes the App's settings only as a form posted by the browser.
    const post = document.createElement("form");
    post.method = "post";
    post.action = start.url;
    const field = document.createElement("input");
    field.type = "hidden";
    field.name = "manifest";
    field.value = start.manifest;
    post.append(field);
    document.body.append(post);
    post.submit();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("setUp")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="github-setup" className="btn btn-primary" disabled={form.pending || leaving}>
            {form.pending || leaving ? tc("working") : t("continueOnGithub")}
          </button>
        </>
      }
    >
      <form id="github-setup" onSubmit={onSubmit} className="flex flex-col gap-4">
        <FormError message={form.formError} />
        <p className="text-sm text-text-muted">{t("setUpIntro")}</p>
        <fieldset>
          <legend className="field-label">{t("owner")}</legend>
          {(["organization", "personal"] as const).map((value) => (
            <label key={value} className="checkbox-row mt-1 items-start">
              <input type="radio" name="gh-owner" checked={owner === value} onChange={() => setOwner(value)} />
              <span>
                <span className="font-semibold">{value === "organization" ? t("ownerOrganization") : t("ownerPersonal")}</span>
                <span className="block text-xs text-text-muted">{value === "organization" ? t("ownerOrganizationHint") : t("ownerPersonalHint")}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {owner === "organization" && (
          <Field htmlFor="gh-owner-login" label={t("organizationName")} hint={t("organizationNameHint")} error={form.errorFor("organization")}>
            <Input id="gh-owner-login" value={organization} onChange={(event) => setOrganization(event.target.value)} maxLength={40} required autoComplete="off" autoCapitalize="none" spellCheck={false} />
          </Field>
        )}
      </form>
    </Modal>
  );
}
