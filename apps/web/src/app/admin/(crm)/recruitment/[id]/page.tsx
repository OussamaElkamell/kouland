"use client";

import { useState, type FormEvent } from "react";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { APPLICATION_STATUSES, type ApplicationDetail, type ApplicationEvent, type ApplicationStatus } from "@kouland/contracts";
import { Icon, Textarea } from "@kouland/ui";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { APPLICATION_STATUS_TONE } from "@/admin/labels";
import { useCan } from "@/admin/session";
import { Badge, ConfirmDialog, DetailList, ErrorNotice, FormError, LoadingRows, PageHeader, Select } from "@/admin/ui";
import { api } from "@/lib/api";

/** One application: the candidate's answers, their CV, where it is in hiring, and the recruiters' notes. */
export default function ApplicationPage() {
  const t = useTranslations("recruitment");
  const tc = useTranslations("common");
  const format = useFormat();
  const router = useRouter();
  const { id } = useParams<{ id: string }>();
  const { can } = useCan();
  const application = useLoad(() => api.recruitment.get(id), [id]);
  const people = useLoad(() => api.users.assignable("RECRUITMENT"), []);
  const change = useSubmit();
  const note = useSubmit();
  const removal = useSubmit();
  const [body, setBody] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const back = { href: "/admin/recruitment", label: t("title") };
  if (application.error) {
    return (
      <>
        <PageHeader title={t("title")} back={back} />
        <ErrorNotice message={application.error.status === 404 ? t("notFound") : application.error.message} onRetry={application.error.status === 404 ? undefined : application.reload} />
      </>
    );
  }
  if (!application.data) return <LoadingRows rows={8} />;
  const d: ApplicationDetail = application.data;
  const canEdit = can("RECRUITMENT", "EDIT");

  async function save(input: { status?: ApplicationStatus; assigneeId?: string | null }) {
    const next = await change.submit(() => api.recruitment.update(id, input));
    if (next) application.setData(next);
  }

  async function addNote(event: FormEvent) {
    event.preventDefault();
    const added = await note.submit(() => api.recruitment.addNote(id, { body }));
    if (added) {
      setBody("");
      application.setData({ ...d, events: [added, ...d.events] });
    }
  }

  async function remove() {
    const done = await removal.submit(async () => {
      await api.recruitment.remove(id);
      return true;
    });
    if (done) router.push("/admin/recruitment");
  }

  const link = (url: string | null) =>
    url && (
      <a href={url} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-text hover:underline">
        {url.replace(/^https?:\/\/(www\.)?/, "")}
      </a>
    );

  return (
    <>
      <PageHeader
        back={back}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {d.fullName}
            <Badge tone={APPLICATION_STATUS_TONE[d.status]}>{t(`status.${d.status}`)}</Badge>
          </span>
        }
        subtitle={`${d.position} · ${t(`options.area.${d.area}`)} · ${t("received", { date: format.dateTime(d.createdAt) })}`}
        actions={
          can("RECRUITMENT", "MANAGE") && (
            <button type="button" className="btn btn-danger-outline btn-sm" onClick={() => setConfirmDelete(true)}>
              <Icon name="trash" className="h-4 w-4" />
              {t("delete")}
            </button>
          )
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex flex-col gap-6">
          <section className="card p-5 sm:p-6">
            <h2 className="mb-4 font-display text-lg font-bold">{t("candidate")}</h2>
            <DetailList
              items={[
                {
                  label: t("fields.email"),
                  value: (
                    <a href={`mailto:${d.email}`} className="font-semibold text-brand-text hover:underline">
                      {d.email}
                    </a>
                  ),
                },
                { label: t("fields.phone"), value: <a href={`tel:${d.phone}`}>{d.phone}</a> },
                { label: t("fields.location"), value: `${d.city}, ${d.country}` },
                { label: t("fields.linkedin"), value: link(d.linkedinUrl) },
                { label: t("fields.portfolio"), value: link(d.portfolioUrl) },
              ]}
            />
          </section>

          <section className="card p-5 sm:p-6">
            <h2 className="mb-4 font-display text-lg font-bold">{t("role")}</h2>
            <DetailList
              items={[
                { label: t("fields.position"), value: d.position },
                { label: t("fields.area"), value: t(`options.area.${d.area}`) },
                { label: t("fields.employmentType"), value: t(`options.employmentType.${d.employmentType}`) },
                { label: t("fields.workMode"), value: t(`options.workMode.${d.workMode}`) },
                { label: t("fields.experience"), value: t(`options.experienceLevel.${d.experienceLevel}`) },
                { label: t("fields.availableFrom"), value: format.date(d.availableFrom) },
                { label: t("fields.salary"), value: d.salaryExpectation },
              ]}
            />
            <div className="mt-5 border-t pt-5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-text-faint">{t("fields.skills")}</h3>
              <p className="mt-1 whitespace-pre-line text-sm">{d.skills}</p>
            </div>
            <div className="mt-5 border-t pt-5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-text-faint">{t("fields.motivation")}</h3>
              <p className="mt-1 whitespace-pre-line text-sm">{d.motivation}</p>
            </div>
          </section>

          <section className="card p-5 sm:p-6">
            <h2 className="mb-4 font-display text-lg font-bold">{t("history")}</h2>
            {canEdit && (
              <form onSubmit={addNote} className="mb-6 flex flex-col gap-2" noValidate>
                <label htmlFor="application-note" className="sr-only">
                  {t("notePlaceholder")}
                </label>
                <Textarea id="application-note" rows={3} placeholder={t("notePlaceholder")} value={body} onChange={(e) => setBody(e.target.value)} invalid={!!note.errorFor("body")} />
                <FormError message={note.formError} />
                <div className="flex justify-end">
                  <button type="submit" className="btn btn-primary btn-sm" disabled={note.pending || !body.trim()}>
                    {note.pending ? tc("saving") : t("addNote")}
                  </button>
                </div>
              </form>
            )}
            <ol className="relative flex flex-col gap-5 border-l pl-6">
              {d.events.map((event) => (
                <EventItem key={event.id} event={event} />
              ))}
              <li className="relative">
                <span className="absolute -left-[2.15rem] flex h-7 w-7 items-center justify-center rounded-full border bg-surface text-text-muted">
                  <Icon name="upload" className="h-3.5 w-3.5" />
                </span>
                <p className="text-sm font-semibold">{t("events.received")}</p>
                <p className="mt-1 text-xs text-text-faint">{format.dateTime(d.createdAt)}</p>
              </li>
            </ol>
          </section>
        </div>

        <aside className="flex flex-col gap-6">
          <section className="card p-5">
            <h2 className="mb-3 font-display text-lg font-bold">{t("cv")}</h2>
            <p className="flex items-center gap-2 truncate text-sm">
              <Icon name="document" className="h-4 w-4 flex-none text-text-muted" />
              <span className="truncate">{d.cv.fileName}</span>
            </p>
            <p className="mt-1 text-xs text-text-faint">{`${Math.max(1, Math.round(d.cv.size / 1024))} KB`}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <a href={api.recruitment.cvUrl(id)} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-sm">
                {t("openCv")}
              </a>
              <a href={api.recruitment.cvUrl(id, true)} className="btn btn-outline btn-sm">
                {t("downloadCv")}
              </a>
            </div>
          </section>

          <section className="card flex flex-col gap-4 p-5">
            <h2 className="font-display text-lg font-bold">{t("hiring")}</h2>
            <FormError message={change.formError} />
            <div>
              <label htmlFor="application-status" className="field-label">
                {t("fields.status")}
              </label>
              <Select id="application-status" value={d.status} onChange={(value) => void save({ status: value as ApplicationStatus })} disabled={!canEdit || change.pending}>
                {APPLICATION_STATUSES.map((value) => (
                  <option key={value} value={value}>
                    {t(`status.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="application-assignee" className="field-label">
                {t("fields.assignee")}
              </label>
              <Select id="application-assignee" value={d.assignee?.id ?? ""} onChange={(value) => void save({ assigneeId: value || null })} disabled={!canEdit || change.pending}>
                <option value="">{t("unassigned")}</option>
                {(people.data ?? []).map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                  </option>
                ))}
              </Select>
            </div>
            <p className="text-xs text-text-faint">{t("consent", { date: format.date(d.consentAt) })}</p>
          </section>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title={t("deleteTitle", { name: d.fullName })}
        body={t("deleteBody")}
        confirmLabel={t("delete")}
        pending={removal.pending}
        error={removal.formError}
        onConfirm={() => void remove()}
        onClose={() => setConfirmDelete(false)}
      />
    </>
  );
}

function EventItem({ event }: { event: ApplicationEvent }) {
  const t = useTranslations("recruitment");
  const format = useFormat();
  const data = event.data ?? {};
  const text =
    event.type === "NOTE"
      ? t("events.note")
      : event.type === "STATUS"
        ? t("events.status", { to: t(`status.${String(data.to ?? "NEW")}`) })
        : data.to
          ? t("events.assigned", { name: String(data.to) })
          : t("events.unassigned");
  return (
    <li className="relative">
      <span className="absolute -left-[2.15rem] flex h-7 w-7 items-center justify-center rounded-full border bg-surface text-text-muted">
        <Icon name={event.type === "NOTE" ? "pencil" : event.type === "STATUS" ? "arrow" : "users"} className="h-3.5 w-3.5" />
      </span>
      <p className="text-sm font-semibold">{text}</p>
      {event.body && <p className="mt-1 whitespace-pre-line rounded-lg bg-surface-2 px-3 py-2 text-sm">{event.body}</p>}
      <p className="mt-1 text-xs text-text-faint">
        {format.dateTime(event.createdAt)}
        {event.user ? ` · ${event.user.name}` : ""}
      </p>
    </li>
  );
}
