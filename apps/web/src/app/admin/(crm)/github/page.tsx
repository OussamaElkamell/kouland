"use client";

import { useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { GithubRepository } from "@kouland/contracts";
import { Field, Icon, Input, Textarea } from "@kouland/ui";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { useCan, useSession } from "@/admin/session";
import { Badge, EmptyState, ErrorNotice, FormError, LoadingRows, Modal, PageHeader, PlatformChip, Select } from "@/admin/ui";
import { api } from "@/lib/api";

const NO_PLATFORM = "none";

/** The repositories of the organizations connected to the GitHub App (GITHUB access). MANAGE creates and links them. */
export default function GithubPage() {
  const t = useTranslations("github");
  const { can, isAdmin } = useCan();
  const { user } = useSession();
  const format = useFormat();
  const allowed = can("GITHUB", "VIEW");
  const manage = can("GITHUB", "MANAGE");
  const setup = useLoad(() => (allowed ? api.github.setup() : Promise.resolve(undefined)), [allowed]);
  const configured = setup.data?.configured === true;
  const repos = useLoad(() => (configured ? api.github.repositories() : Promise.resolve(undefined)), [configured]);
  const link = useSubmit();
  const [query, setQuery] = useState("");
  const [org, setOrg] = useState("");
  const [platform, setPlatform] = useState("");
  const [creating, setCreating] = useState(false);
  const [saved, setSaved] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const items = repos.data?.items;
  const orgs = useMemo(() => {
    const seen = new Map<string, string>();
    for (const repo of items ?? []) seen.set(repo.installation.id, repo.installation.login);
    return [...seen].map(([id, login]) => ({ id, login })).sort((a, b) => a.login.localeCompare(b.login));
  }, [items]);
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    return (items ?? []).filter(
      (repo) =>
        (!org || repo.installation.id === org) &&
        (!platform || (platform === NO_PLATFORM ? repo.platform === null : repo.platform?.id === platform)) &&
        (!words || repo.fullName.toLowerCase().includes(words) || (repo.description ?? "").toLowerCase().includes(words)),
    );
  }, [items, query, org, platform]);

  if (!allowed) return <ErrorNotice message={t("noAccess")} />;
  if (setup.error) return <ErrorNotice message={setup.error.message} onRetry={setup.reload} />;
  if (!setup.data) return <LoadingRows rows={6} />;

  const settingsLink = isAdmin && (
    <Link href="/admin/settings/github" className="btn btn-outline btn-sm">
      {t("openSettings")}
    </Link>
  );

  async function changePlatform(repo: GithubRepository, value: string) {
    setSaved(null);
    const ok = await link.submit(async () => {
      await api.github.linkRepository(repo.id, { installationId: repo.installation.id, platformId: value || null });
      return true;
    });
    if (ok) {
      setSaved(repo.id);
      await repos.reload();
    }
  }

  return (
    <>
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          manage &&
          configured && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>
              <Icon name="plus" className="h-4 w-4" />
              {t("create")}
            </button>
          )
        }
      />
      {notice && <p className="mb-4 rounded-lg bg-success/10 px-4 py-3 text-sm">{notice}</p>}
      {link.formError && (
        <div className="mb-4">
          <ErrorNotice message={link.formError} />
        </div>
      )}

      {!configured ? (
        <div className="card">
          <EmptyState icon="code" title={t("notSetUp")} body={t("notSetUpBody")} action={settingsLink || undefined} />
        </div>
      ) : repos.error ? (
        <ErrorNotice message={repos.error.message} onRetry={repos.reload} />
      ) : !repos.data ? (
        <LoadingRows rows={6} />
      ) : repos.data.items.length === 0 && repos.data.failed.length === 0 && orgs.length === 0 ? (
        <div className="card">
          <EmptyState icon="code" title={t("noOrgs")} body={t("noOrgsBody")} action={settingsLink || undefined} />
        </div>
      ) : (
        <>
          {repos.data.failed.length > 0 && (
            <p className="mb-4 rounded-lg bg-warning/10 px-4 py-3 text-sm">{t("failed", { orgs: repos.data.failed.map((login) => `@${login}`).join(", ") })}</p>
          )}
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Input id="github-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("search")} aria-label={t("search")} className="max-w-xs" />
            {orgs.length > 1 && (
              <Select id="github-org" value={org} onChange={setOrg} className="max-w-[14rem]">
                <option value="">{t("allOrgs")}</option>
                {orgs.map((item) => (
                  <option key={item.id} value={item.id}>
                    @{item.login}
                  </option>
                ))}
              </Select>
            )}
            {user.platforms.length > 0 && (
              <Select id="github-platform" value={platform} onChange={setPlatform} className="max-w-[14rem]">
                <option value="">{t("allPlatforms")}</option>
                {user.platforms.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
                <option value={NO_PLATFORM}>{t("noPlatform")}</option>
              </Select>
            )}
            <span className="text-sm text-text-faint">{t("count", { count: shown.length })}</span>
          </div>

          <div className="card overflow-hidden">
            {shown.length === 0 ? (
              <EmptyState icon="code" title={t("empty")} body={t("emptyBody")} />
            ) : (
              <ul className="divide-y">
                {shown.map((repo) => (
                  <li key={repo.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2">
                        <a href={repo.url} target="_blank" rel="noreferrer" className="font-semibold hover:underline" title={t("openOnGithub")}>
                          {repo.fullName}
                        </a>
                        <Badge tone={repo.private ? "neutral" : "info"}>{repo.private ? t("private") : t("public")}</Badge>
                        {repo.isTemplate && <Badge tone="neutral">{t("template")}</Badge>}
                        {repo.archived && <Badge tone="warning">{t("archived")}</Badge>}
                      </p>
                      {repo.description && <p className="mt-0.5 truncate text-sm text-text-muted">{repo.description}</p>}
                      {repo.pushedAt && <p className="text-xs text-text-faint">{t("pushed", { date: format.date(repo.pushedAt) })}</p>}
                    </div>
                    {manage && (repo.platform === null || user.platforms.some((item) => item.id === repo.platform?.id)) ? (
                      <div className="flex items-center gap-2">
                        <Select id={`repo-platform-${repo.id}`} value={repo.platform?.id ?? ""} disabled={link.pending} onChange={(value) => void changePlatform(repo, value)} className="w-48">
                          <option value="">{t("noPlatform")}</option>
                          {user.platforms.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                        </Select>
                        <label htmlFor={`repo-platform-${repo.id}`} className="sr-only">
                          {t("linkLabel", { name: repo.fullName })}
                        </label>
                        {saved === repo.id && <Icon name="check" className="h-4 w-4 text-success" aria-label={t("linked")} />}
                      </div>
                    ) : repo.platform ? (
                      <PlatformChip platform={repo.platform} size="sm" />
                    ) : (
                      <span className="text-sm text-text-faint">{t("noPlatform")}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {creating && (
        <CreateRepository
          repositories={repos.data?.items ?? []}
          onClose={() => setCreating(false)}
          onCreated={(repo) => {
            setCreating(false);
            setNotice(t("created", { name: repo.fullName }));
            void repos.reload();
          }}
        />
      )}
    </>
  );
}

function CreateRepository({ repositories, onClose, onCreated }: { repositories: GithubRepository[]; onClose: () => void; onCreated: (repo: GithubRepository) => void }) {
  const t = useTranslations("github");
  const tc = useTranslations("common");
  const { user } = useSession();
  const { isAdmin } = useCan();
  const connection = useLoad(() => (isAdmin ? api.github.connection() : Promise.resolve(undefined)), [isAdmin]);
  const form = useSubmit();
  // Organizations come from the repositories when the account is not an administrator (the connection is admin-only).
  const orgs = useMemo(() => {
    const fromAdmin = connection.data?.installations.filter((item) => item.accountType === "Organization" && !item.suspended).map((item) => ({ id: item.id, login: item.login }));
    if (fromAdmin) return fromAdmin;
    const seen = new Map<string, string>();
    for (const repo of repositories) if (repo.owner === repo.installation.login) seen.set(repo.installation.id, repo.installation.login);
    return [...seen].map(([id, login]) => ({ id, login }));
  }, [connection.data, repositories]);
  const templates = repositories.filter((repo) => repo.isTemplate);
  const [values, setValues] = useState({ installationId: "", name: "", description: "", private: true, template: "", platformId: "" });
  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => setValues((current) => ({ ...current, [key]: value }));
  const installationId = values.installationId || orgs[0]?.id || "";

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const repo = await form.submit(() =>
      api.github.createRepository({
        installationId,
        name: values.name,
        description: values.description,
        private: values.private,
        template: values.template,
        platformId: values.platformId || null,
      }),
    );
    if (repo) onCreated(repo);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("createTitle")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="github-create" className="btn btn-primary" disabled={form.pending || !installationId}>
            {form.pending ? tc("working") : t("createAction")}
          </button>
        </>
      }
    >
      {isAdmin && !connection.data && !connection.error ? (
        <LoadingRows rows={3} />
      ) : orgs.length === 0 ? (
        <p className="text-sm text-text-muted">{t("noOrgForCreate")}</p>
      ) : (
        <form id="github-create" onSubmit={onSubmit} className="flex flex-col gap-4">
          <FormError message={form.formError} />
          <Field htmlFor="gh-org" label={t("organization")} hint={t("orgHint")} error={form.errorFor("installationId")}>
            <Select id="gh-org" value={installationId} onChange={(value) => set("installationId", value)}>
              {orgs.map((item) => (
                <option key={item.id} value={item.id}>
                  @{item.login}
                </option>
              ))}
            </Select>
          </Field>
          <Field htmlFor="gh-name" label={t("name")} hint={t("nameHint")} error={form.errorFor("name")}>
            <Input id="gh-name" value={values.name} onChange={(event) => set("name", event.target.value)} maxLength={100} required autoComplete="off" />
          </Field>
          <Field htmlFor="gh-description" label={t("description")} optionalLabel={tc("optional")} error={form.errorFor("description")}>
            <Textarea id="gh-description" value={values.description} onChange={(event) => set("description", event.target.value)} maxLength={350} rows={2} />
          </Field>
          <fieldset>
            <legend className="field-label">{t("visibility")}</legend>
            {([true, false] as const).map((isPrivate) => (
              <label key={String(isPrivate)} className="checkbox-row mt-1 items-start">
                <input type="radio" name="gh-visibility" checked={values.private === isPrivate} onChange={() => set("private", isPrivate)} />
                <span>
                  <span className="font-semibold">{isPrivate ? t("private") : t("public")}</span>
                  <span className="block text-xs text-text-muted">{isPrivate ? t("privateHint") : t("publicHint")}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {templates.length > 0 && (
            <Field htmlFor="gh-template" label={t("templateLabel")} hint={t("templateHint")} error={form.errorFor("template")}>
              <Select id="gh-template" value={values.template} onChange={(value) => set("template", value)}>
                <option value="">{t("noTemplate")}</option>
                {templates.map((repo) => (
                  <option key={repo.id} value={repo.fullName}>
                    {repo.fullName}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {user.platforms.length > 0 && (
            <Field htmlFor="gh-platform" label={t("platform")} optionalLabel={tc("optional")} hint={t("platformHint")} error={form.errorFor("platformId")}>
              <Select id="gh-platform" value={values.platformId} onChange={(value) => set("platformId", value)}>
                <option value="">{t("noPlatform")}</option>
                {user.platforms.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </form>
      )}
    </Modal>
  );
}
