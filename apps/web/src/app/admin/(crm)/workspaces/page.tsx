"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { CreatedWorkspace, Workspace } from "@kouland/contracts";
import { Field, Icon, Input } from "@kouland/ui";
import { useLoad, useSubmit } from "@/admin/hooks";
import { useCan, useSession } from "@/admin/session";
import { Badge, ConfirmDialog, ErrorNotice, FormError, LoadingRows, Modal, PageHeader } from "@/admin/ui";
import { switchWorkspace } from "@/admin/workspace";
import { EMPTY_WORKSPACE, WorkspaceFields, workspaceValues, type WorkspaceValues } from "@/admin/workspace-fields";
import { api } from "@/lib/api";

type Pending = { kind: "archive" | "restore" | "primary"; workspace: Workspace } | null;

/** Account owners: every business in the account. Create one, rename it, archive it, choose the primary one. */
export default function WorkspacesPage() {
  const t = useTranslations("workspaces");
  const tc = useTranslations("common");
  const { isOwner } = useCan();
  const { user, refresh } = useSession();
  const list = useLoad(() => (isOwner ? api.workspaces.list() : Promise.resolve([])), [isOwner]);
  const form = useSubmit();
  const action = useSubmit();
  const [editing, setEditing] = useState<Workspace | "new" | null>(null);
  const [values, setValues] = useState<WorkspaceValues>(EMPTY_WORKSPACE);
  const [admin, setAdmin] = useState({ email: "", name: "" });
  const [created, setCreated] = useState<CreatedWorkspace | null>(null);
  const [pending, setPending] = useState<Pending>(null);

  if (!isOwner) return <ErrorNotice message={t("ownerOnly")} />;

  function open(workspace: Workspace | "new") {
    setValues(workspace === "new" ? EMPTY_WORKSPACE : workspaceValues(workspace));
    setAdmin({ email: "", name: "" });
    setEditing(workspace);
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const details = { name: values.name, legalName: values.legalName, timeZone: values.timeZone, currency: values.currency };
    if (editing === "new") {
      const result = await form.submit(() => api.workspaces.create({ ...details, slug: values.slug, adminEmail: admin.email, adminName: admin.name }));
      if (!result) return;
      setEditing(null);
      setCreated(result);
    } else if (editing) {
      const saved = await form.submit(() => api.workspaces.update(editing.id, { ...details, slug: values.slug }));
      if (!saved) return;
      setEditing(null);
    }
    await Promise.all([list.reload(), refresh()]);
  }

  async function confirm() {
    if (!pending) return;
    const { kind, workspace } = pending;
    const input = kind === "primary" ? { isPrimary: true as const } : { isArchived: kind === "archive" };
    const saved = await action.submit(() => api.workspaces.update(workspace.id, input));
    if (!saved) return;
    setPending(null);
    await Promise.all([list.reload(), refresh()]);
  }

  return (
    <>
      <PageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <button type="button" className="btn btn-primary btn-sm" onClick={() => open("new")}>
            <Icon name="plus" className="h-4 w-4" />
            {t("add")}
          </button>
        }
      />

      <div className="card overflow-hidden">
        {list.error ? (
          <div className="p-4">
            <ErrorNotice message={list.error.message} onRetry={list.reload} />
          </div>
        ) : !list.data ? (
          <LoadingRows rows={3} />
        ) : (
          <ul className="divide-y">
            {list.data.map((workspace) => {
              const here = workspace.id === user.workspace.id;
              return (
                <li key={workspace.id} className={`flex flex-wrap items-center gap-4 px-5 py-4 ${workspace.isArchived ? "opacity-60" : ""}`}>
                  <span className="flex h-10 w-10 flex-none items-center justify-center rounded-lg bg-surface-2 font-bold" aria-hidden="true">
                    {workspace.name.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">
                      {workspace.name}
                      {here && <Badge tone="brand">{t("thisTab")}</Badge>}
                      {workspace.isPrimary && <Badge tone="info">{t("primary")}</Badge>}
                      {workspace.isArchived && <Badge>{t("archived")}</Badge>}
                      {!workspace.isArchived && workspace.onboardingLeft.length > 0 && <Badge tone="warning">{t("setupPending")}</Badge>}
                    </p>
                    <p className="text-xs text-text-muted">
                      {[workspace.legalName, t("counts", { members: workspace.members, customers: workspace.customers, platforms: workspace.platforms })]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {!workspace.isArchived && !here && (
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => switchWorkspace(workspace.id)}>
                        {t("open")}
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => open(workspace)}>
                      <Icon name="pencil" className="h-4 w-4" />
                      {tc("edit")}
                    </button>
                    {!workspace.isArchived && !workspace.isPrimary && (
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPending({ kind: "primary", workspace })}>
                        {t("makePrimary")}
                      </button>
                    )}
                    {!workspace.isPrimary && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setPending({ kind: workspace.isArchived ? "restore" : "archive", workspace })}
                      >
                        {workspace.isArchived ? t("restore") : t("archive")}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="mt-3 text-xs text-text-muted">{t("primaryHelp")}</p>

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing === "new" ? t("add") : t("edit")}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setEditing(null)}>
              {tc("cancel")}
            </button>
            <button type="submit" form="workspace-form" className="btn btn-primary" disabled={form.pending}>
              {form.pending ? tc("saving") : editing === "new" ? t("create") : tc("save")}
            </button>
          </>
        }
      >
        <form id="workspace-form" onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <FormError message={form.formError} />
          <WorkspaceFields id="workspace" values={values} onChange={setValues} errorFor={form.errorFor} slugOptional={editing === "new"} />
          {editing === "new" && (
            <fieldset className="flex flex-col gap-4 rounded-lg border p-4">
              <legend className="px-1 text-sm font-semibold">{t("adminTitle")}</legend>
              <p className="-mt-2 text-xs text-text-muted">{t("adminHelp")}</p>
              <Field htmlFor="workspace-admin-email" label={t("adminEmail")} optionalLabel={tc("optional")} error={form.errorFor("adminEmail")}>
                <Input
                  id="workspace-admin-email"
                  type="email"
                  value={admin.email}
                  onChange={(e) => setAdmin({ ...admin, email: e.target.value })}
                  invalid={!!form.errorFor("adminEmail")}
                />
              </Field>
              {admin.email.trim() && (
                <Field htmlFor="workspace-admin-name" label={t("adminName")} optionalLabel={tc("optional")} error={form.errorFor("adminName")}>
                  <Input id="workspace-admin-name" value={admin.name} onChange={(e) => setAdmin({ ...admin, name: e.target.value })} />
                </Field>
              )}
            </fieldset>
          )}
        </form>
      </Modal>

      <Modal
        open={created !== null}
        onClose={() => setCreated(null)}
        title={t("createdTitle")}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setCreated(null)}>
              {tc("close")}
            </button>
            {created && (
              <button type="button" className="btn btn-primary" onClick={() => switchWorkspace(created.workspace.id)}>
                {t("openNew")}
              </button>
            )}
          </>
        }
      >
        {created && (
          <div className="flex flex-col gap-3 text-sm">
            <p>{t("createdBody", { name: created.workspace.name })}</p>
            {created.invitation &&
              (created.invitation.link ? (
                <>
                  <p className="text-warning">{t("inviteNotSent")}</p>
                  <Input id="workspace-invite-link" readOnly value={created.invitation.link} onFocus={(e) => e.currentTarget.select()} aria-label={t("inviteLink")} />
                </>
              ) : (
                <p className="text-text-muted">{created.invitation.emailSent ? t("inviteSent") : t("adminAdded")}</p>
              ))}
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={pending !== null}
        title={pending ? t(`confirm.${pending.kind}.title`, { name: pending.workspace.name }) : ""}
        body={pending ? t(`confirm.${pending.kind}.body`, { name: pending.workspace.name }) : ""}
        confirmLabel={pending ? t(`confirm.${pending.kind}.action`) : ""}
        pending={action.pending}
        error={action.formError}
        onConfirm={() => void confirm()}
        onClose={() => setPending(null)}
      />
    </>
  );
}
