"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import type { Announcement } from "@kouland/contracts";
import { Field, Icon, Input, Textarea } from "@kouland/ui";
import { HrTabs } from "@/admin/hr/hr-ui";
import { AnnouncementText } from "@/admin/hr/portal-ui";
import { useLoad, useSubmit } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { ConfirmDialog, EmptyState, ErrorNotice, FormError, LoadingRows, Modal, PageHeader, Select } from "@/admin/ui";
import { DateInput } from "@/components/date-input";
import { api } from "@/lib/api";

/** HR → Announcements: news shown on My HR, to everyone or to one department. */
export default function AnnouncementsPage() {
  const t = useTranslations("portal");
  const th = useTranslations("hr");
  const { can } = useCan();
  const canEdit = can("HR", "EDIT");
  const list = useLoad(() => api.hr.announcements(), []);
  const [editing, setEditing] = useState<Announcement | "new" | null>(null);
  const [deleting, setDeleting] = useState<Announcement | null>(null);
  const removal = useSubmit();

  if (!can("HR", "VIEW")) return <ErrorNotice message={th("noAccess")} />;

  async function remove() {
    if (!deleting) return;
    const done = await removal.submit(async () => {
      await api.hr.removeAnnouncement(deleting.id);
      return true;
    });
    if (done) {
      setDeleting(null);
      void list.reload();
    }
  }

  const add = canEdit && (
    <button type="button" className="btn btn-primary btn-sm" onClick={() => setEditing("new")}>
      <Icon name="plus" className="h-4 w-4" />
      {t("newAnnouncement")}
    </button>
  );

  return (
    <>
      <PageHeader title={th("title")} subtitle={t("announcementsSubtitle")} actions={add || undefined} />
      <HrTabs active="announcements" />
      <div className="card overflow-hidden">
        {list.error ? (
          <div className="p-4">
            <ErrorNotice message={list.error.message} onRetry={list.reload} />
          </div>
        ) : !list.data ? (
          <LoadingRows rows={4} />
        ) : list.data.length === 0 ? (
          <EmptyState icon="message" title={t("noAnnouncements")} body={t("noAnnouncementsBody")} action={add || undefined} />
        ) : (
          <ul className="divide-y">
            {list.data.map((item) => (
              <li key={item.id} className="flex flex-wrap items-start gap-3 px-5 py-4">
                <AnnouncementText item={item} />
                {canEdit && (
                  <span className="flex gap-1">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(item)}>
                      <Icon name="pencil" className="h-4 w-4" />
                      {th("edit")}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm !px-2 text-error" aria-label={th("delete")} onClick={() => setDeleting(item)}>
                      <Icon name="trash" className="h-4 w-4" />
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {editing && (
        <EditDialog
          item={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void list.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t("deleteAnnouncement")}
        body={deleting?.title ?? ""}
        confirmLabel={th("delete")}
        pending={removal.pending}
        error={removal.formError}
        onConfirm={() => void remove()}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

function EditDialog({ item, onClose, onSaved }: { item: Announcement | null; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("portal");
  const th = useTranslations("hr");
  const tc = useTranslations("common");
  const options = useLoad(() => api.hr.employeeOptions(), []);
  const [values, setValues] = useState({ title: item?.title ?? "", body: item?.body ?? "", departmentId: item?.department?.id ?? "", isPinned: item?.isPinned ?? false, expiresOn: item?.expiresOn ?? "" });
  const form = useSubmit();
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await form.submit(() => (item ? api.hr.updateAnnouncement(item.id, values) : api.hr.createAnnouncement(values)))) onSaved();
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={item ? t("editAnnouncement") : t("newAnnouncement")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="announcement-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : item ? tc("save") : t("publish")}
          </button>
        </>
      }
    >
      <form id="announcement-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <Field htmlFor="an-title" label={t("announcementTitle")} error={form.errorFor("title")}>
          <Input id="an-title" value={values.title} maxLength={120} onChange={(e) => setValues({ ...values, title: e.target.value })} invalid={!!form.errorFor("title")} />
        </Field>
        <Field htmlFor="an-body" label={t("announcementBody")} error={form.errorFor("body")}>
          <Textarea id="an-body" rows={6} value={values.body} maxLength={5000} onChange={(e) => setValues({ ...values, body: e.target.value })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field htmlFor="an-department" label={t("audience")} error={form.errorFor("departmentId")}>
            <Select id="an-department" value={values.departmentId} onChange={(departmentId) => setValues({ ...values, departmentId })}>
              <option value="">{t("everyone")}</option>
              {(options.data?.departments ?? (item?.department ? [item.department] : [])).map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field htmlFor="an-expires" label={t("expiresOn")} optionalLabel={tc("optional")} error={form.errorFor("expiresOn")}>
            <DateInput id="an-expires" value={values.expiresOn} onChange={(expiresOn) => setValues({ ...values, expiresOn })} invalid={!!form.errorFor("expiresOn")} />
          </Field>
        </div>
        <label className="checkbox-row">
          <input type="checkbox" checked={values.isPinned} onChange={(e) => setValues({ ...values, isPinned: e.target.checked })} />
          <span>{t("pin")}</span>
        </label>
        {!item && <p className="text-xs text-text-muted">{t("publishHint")}</p>}
      </form>
    </Modal>
  );
}
