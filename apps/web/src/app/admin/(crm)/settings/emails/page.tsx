"use client";

import { Suspense, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import type { EmailProvider, InboxSettings } from "@kouland/contracts";
import { Field, Icon, Input } from "@kouland/ui";
import { CopyButton } from "@/admin/code-block";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { Badge, ConfirmDialog, EmptyState, ErrorNotice, FormError, LoadingRows, Modal, PageHeader } from "@/admin/ui";
import { api } from "@/lib/api";

const PROVIDER_NAME: Record<EmailProvider, string> = { GOOGLE: "Google Workspace", MICROSOFT: "Microsoft 365" };

/** Administrators: connect the company's shared inboxes and choose which accounts and departments use each one. */
export default function EmailSettingsPage() {
  return (
    <Suspense fallback={<LoadingRows rows={6} />}>
      <EmailSettings />
    </Suspense>
  );
}

function EmailSettings() {
  const t = useTranslations("emailSettings");
  const params = useSearchParams();
  const { isAdmin } = useCan();
  const settings = useLoad(() => api.email.settings(), []);
  const [editing, setEditing] = useState<InboxSettings | null>(null);
  const [removing, setRemoving] = useState<InboxSettings | null>(null);
  const remove = useSubmit();
  const format = useFormat();

  if (!isAdmin) return <ErrorNotice message={t("adminOnly")} />;
  if (settings.error) return <ErrorNotice message={settings.error.message} onRetry={settings.reload} />;
  if (!settings.data) return <LoadingRows rows={6} />;
  const data = settings.data;

  const result = params.get("inbox");
  const notice =
    result === "connected" ? { tone: "bg-success/10", text: t("connected") } : result === "denied" ? { tone: "bg-warning/10", text: t("denied") } : result === "error" ? { tone: "bg-error/10", text: t("failed", { reason: params.get("reason") ?? "" }) } : null;

  return (
    <>
      <PageHeader title={t("title")} subtitle={t("subtitle")} />
      {notice && <p className={`mb-4 rounded-lg px-4 py-3 text-sm ${notice.tone}`}>{notice.text}</p>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="flex flex-col gap-4">
          {data.inboxes.length === 0 ? (
            <div className="card">
              <EmptyState icon="mail" title={t("none")} body={t("noneBody")} />
            </div>
          ) : (
            data.inboxes.map((inbox) => (
              <article key={inbox.id} className="card p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="flex flex-wrap items-center gap-2 font-display text-lg font-bold">
                      {inbox.name}
                      <Badge tone={inbox.needsReconnect ? "warning" : "success"}>{inbox.needsReconnect ? t("needsReconnect") : t("working")}</Badge>
                    </h2>
                    <p className="text-sm text-text-muted">
                      {inbox.address} · {PROVIDER_NAME[inbox.provider]}
                    </p>
                    {inbox.signedInAs !== inbox.address && <p className="text-xs text-text-faint">{t("signedInAs", { account: inbox.signedInAs })}</p>}
                    {inbox.syncedUntil && <p className="text-xs text-text-faint">{t("syncedUntil", { when: format.dateTime(inbox.syncedUntil) })}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing(inbox)}>
                      {t("access")}
                    </button>
                    <a
                      href={api.email.connectUrl(inbox.provider === "GOOGLE" ? "google" : "microsoft", { inbox: inbox.id, ...(inbox.signedInAs !== inbox.address ? { shared: inbox.address } : {}) })}
                      className="btn btn-ghost btn-sm"
                    >
                      {t("reconnect")}
                    </a>
                    <button type="button" className="btn btn-ghost btn-sm text-error" onClick={() => setRemoving(inbox)}>
                      {t("disconnect")}
                    </button>
                  </div>
                </div>
                <AccessSummary inbox={inbox} />
              </article>
            ))
          )}
        </section>

        <aside className="flex flex-col gap-4">
          <ConnectCard available={data.available} />
          <details className="card p-5 text-sm">
            <summary className="cursor-pointer font-semibold">{t("setupTitle")}</summary>
            <p className="mt-3 text-text-muted">{t("setupHint")}</p>
            <dl className="mt-3 flex flex-col gap-3">
              {(["GOOGLE", "MICROSOFT"] as const).map((provider) => (
                <div key={provider}>
                  <dt className="field-label">{t("redirectUri", { provider: PROVIDER_NAME[provider] })}</dt>
                  <dd className="flex flex-wrap items-center gap-2">
                    <code className="break-all rounded-md bg-surface-2 px-2 py-1 text-xs">{data.redirectUris[provider]}</code>
                    <CopyButton text={data.redirectUris[provider]} />
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        </aside>
      </div>

      {editing && (
        <AccessDialog
          inbox={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void settings.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={removing !== null}
        title={t("disconnectTitle", { name: removing?.name ?? "" })}
        body={t("disconnectBody")}
        confirmLabel={t("disconnect")}
        pending={remove.pending}
        error={remove.formError}
        onClose={() => setRemoving(null)}
        onConfirm={() =>
          void remove
            .submit(async () => {
              if (removing) await api.email.removeInbox(removing.id);
              return true;
            })
            .then((done) => {
              if (!done) return;
              setRemoving(null);
              void settings.reload();
            })
        }
      />
    </>
  );
}

/** Who uses the inbox, in one line under it. */
function AccessSummary({ inbox }: { inbox: InboxSettings }) {
  const t = useTranslations("emailSettings");
  const users = useLoad(() => api.users.list(), []);
  const departments = useLoad(() => api.departments.list(true), []);
  const names = [
    ...(departments.data ?? []).filter((d) => inbox.departmentIds.includes(d.id)).map((d) => d.name),
    ...(users.data ?? []).filter((u) => inbox.userIds.includes(u.id)).map((u) => u.name),
  ];
  return <p className="mt-3 border-t pt-3 text-sm text-text-muted">{names.length ? t("usedBy", { names: names.join(", ") }) : t("adminsOnly")}</p>;
}

function ConnectCard({ available }: { available: EmailProvider[] }) {
  const t = useTranslations("emailSettings");
  const [name, setName] = useState("");
  const [shared, setShared] = useState("");

  if (available.length === 0) {
    return (
      <section className="card p-5 text-sm">
        <h2 className="mb-2 font-display text-lg font-bold">{t("connectTitle")}</h2>
        <p className="text-text-muted">{t("notSetUp")}</p>
      </section>
    );
  }
  return (
    <section className="card flex flex-col gap-4 p-5">
      <h2 className="font-display text-lg font-bold">{t("connectTitle")}</h2>
      <p className="text-sm text-text-muted">{t("connectHint")}</p>
      <Field htmlFor="inbox-name" label={t("name")} hint={t("nameHint")}>
        <Input id="inbox-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={t("namePlaceholder")} />
      </Field>
      {available.includes("MICROSOFT") && (
        <Field htmlFor="inbox-shared" label={t("shared")} optionalLabel={t("microsoftOnly")} hint={t("sharedHint")}>
          <Input id="inbox-shared" type="email" value={shared} onChange={(e) => setShared(e.target.value)} placeholder="contact@koulandtechnology.com" />
        </Field>
      )}
      <div className="flex flex-col gap-2">
        {available.map((provider) => (
          <a
            key={provider}
            href={api.email.connectUrl(provider === "GOOGLE" ? "google" : "microsoft", { name: name.trim() || undefined, ...(provider === "MICROSOFT" && shared.trim() ? { shared: shared.trim() } : {}) })}
            className="btn btn-primary btn-sm"
          >
            <Icon name="mail" className="h-4 w-4" />
            {t("connectWith", { provider: PROVIDER_NAME[provider] })}
          </a>
        ))}
      </div>
    </section>
  );
}

/** Name of the inbox, and the accounts and departments that use it. */
function AccessDialog({ inbox, onClose, onSaved }: { inbox: InboxSettings; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("emailSettings");
  const tc = useTranslations("common");
  const users = useLoad(() => api.users.list(), []);
  const departments = useLoad(() => api.departments.list(true), []);
  const [name, setName] = useState(inbox.name);
  const [userIds, setUserIds] = useState(inbox.userIds);
  const [departmentIds, setDepartmentIds] = useState(inbox.departmentIds);
  const form = useSubmit();

  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const done = await form.submit(async () => {
      await api.email.updateInbox(inbox.id, { name, userIds, departmentIds });
      return true;
    });
    if (done) onSaved();
  }

  const people = (users.data ?? []).filter((u) => u.isActive && u.role !== "ADMIN");
  return (
    <Modal
      open
      onClose={onClose}
      title={t("accessTitle", { name: inbox.name })}
      wide
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="inbox-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      <form id="inbox-form" onSubmit={submit} className="flex flex-col gap-5" noValidate>
        <FormError message={form.formError} />
        <Field htmlFor="inbox-edit-name" label={t("name")} error={form.errorFor("name")}>
          <Input id="inbox-edit-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} invalid={!!form.errorFor("name")} />
        </Field>
        <p className="text-sm text-text-muted">{t("accessHint")}</p>
        <fieldset>
          <legend className="field-label">{t("departments")}</legend>
          {departments.data && departments.data.length === 0 && <p className="text-sm text-text-muted">{t("noDepartments")}</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            {(departments.data ?? []).map((d) => (
              <label key={d.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={departmentIds.includes(d.id)} onChange={() => setDepartmentIds(toggle(departmentIds, d.id))} />
                {d.name}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="field-label">{t("accounts")}</legend>
          {users.data && people.length === 0 && <p className="text-sm text-text-muted">{t("noAccounts")}</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            {people.map((u) => (
              <label key={u.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={userIds.includes(u.id)} onChange={() => setUserIds(toggle(userIds, u.id))} />
                <span>
                  {u.name} <span className="text-text-muted">· {u.email}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </form>
    </Modal>
  );
}
