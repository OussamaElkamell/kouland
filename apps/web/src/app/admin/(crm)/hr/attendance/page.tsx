"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { PAY_FREQUENCIES, type AttendanceBoard, type AttendanceCorrection, type AttendanceDay, type BoardRow, type PayFrequency, type WorkLocation } from "@kouland/contracts";
import { Field, Icon, Input, Textarea } from "@kouland/ui";
import { BOARD_TONE, CorrectionDetails, CorrectionDialog, DayEvents, DayFlags } from "@/admin/hr/attendance-ui";
import { EmployeeAvatar, HrTabs, Section } from "@/admin/hr/hr-ui";
import { PeriodSelect, TimesheetDialog, TimesheetStatusBadge, useHours } from "@/admin/hr/timesheet-ui";
import { useFormat, useLoad, useSubmit, useUrlState } from "@/admin/hooks";
import { useCan } from "@/admin/session";
import { Badge, ConfirmDialog, EmptyState, ErrorNotice, FormError, LoadingRows, Modal, PageHeader, Select } from "@/admin/ui";
import { DateInput } from "@/components/date-input";
import { api } from "@/lib/api";

const REFRESH_MS = 30_000;
const VIEWS = ["live", "history", "timesheets", "corrections", "locations"] as const;

const isoDay = (daysAgo = 0) => {
  const date = new Date(Date.now() - daysAgo * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

/**
 * Attendance: who is working now, the punches of past days, corrections to decide and work locations. Everyone with
 * Attendance access sees the whole workspace; managers and department heads see their team.
 */
export default function AttendancePage() {
  const t = useTranslations("attendance");
  const th = useTranslations("hr");
  const { can } = useCan();
  const seesAll = can("ATTENDANCE", "VIEW");
  const [url, setUrl] = useUrlState({ view: "live" });
  const views = VIEWS.filter((v) => v !== "locations" || seesAll);
  const view = views.find((v) => v === url.view) ?? "live";
  const board = useLoad(() => api.hr.attendanceBoard(), []);
  const [waiting, setWaiting] = useState(0);

  const { reload } = board;
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);
  useEffect(() => {
    if (board.data) setWaiting(board.data.rows.reduce((sum, row) => sum + row.pendingCorrections, 0));
  }, [board.data]);

  if (board.error?.status === 403) return <ErrorNotice message={t("noAccess")} />;

  return (
    <>
      <PageHeader title={seesAll ? th("title") : t("teamTitle")} subtitle={t("subtitle")} back={seesAll ? undefined : { href: "/admin/my-hr", label: t("myHr") }} />
      {seesAll && <HrTabs active="attendance" />}
      <div className="mb-5 flex flex-wrap gap-2">
        {views.map((v) => (
          <button key={v} type="button" aria-pressed={view === v} onClick={() => setUrl({ view: v })} className={`btn btn-sm ${view === v ? "btn-secondary" : "btn-outline"}`}>
            {t(`views.${v}`)}
            {v === "corrections" && waiting > 0 && <span className="ml-1 rounded-full bg-brand px-1.5 text-[0.65rem] font-bold text-on-brand">{waiting}</span>}
          </button>
        ))}
        {!seesAll && (
          <Link href="/admin/hr/reports" className="btn btn-sm btn-outline">
            {th("tabs.reports")}
          </Link>
        )}
      </div>
      {board.error && !board.data ? (
        <ErrorNotice message={board.error.message} onRetry={board.reload} />
      ) : !board.data ? (
        <LoadingRows rows={6} />
      ) : view === "live" ? (
        <Live board={board.data} />
      ) : view === "history" ? (
        <History board={board.data} onChanged={board.reload} />
      ) : view === "timesheets" ? (
        <Timesheets />
      ) : view === "corrections" ? (
        <Corrections onChanged={board.reload} />
      ) : (
        <Locations people={board.data.rows} />
      )}
    </>
  );
}

// ---- Live board ----

const needsAttention = (row: BoardRow) => row.breakAlert !== null || row.placeIssue !== null || row.missingClockOuts.length > 0 || row.pendingCorrections > 0;
const FILTERS = {
  all: () => true,
  working: (row: BoardRow) => row.status === "WORKING",
  onBreak: (row: BoardRow) => row.status === "MEAL" || row.status === "BREAK",
  late: (row: BoardRow) => row.status === "LATE" || (row.lateMinutes ?? 0) > 0,
  absent: (row: BoardRow) => row.status === "ABSENT",
  away: (row: BoardRow) => row.status === "ON_LEAVE",
  attention: needsAttention,
} as const;
type Filter = keyof typeof FILTERS;

function Live({ board }: { board: AttendanceBoard }) {
  const t = useTranslations("attendance");
  const [filter, setFilter] = useState<Filter>("all");
  const rows = board.rows.filter(FILTERS[filter]);
  if (board.rows.length === 0) return <EmptyState icon="clock" title={t("noEmployees")} />;
  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {(Object.keys(FILTERS) as Filter[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={`rounded-xl border p-3 text-left hover:border-brand/40 ${filter === key ? "border-brand bg-brand/5" : "bg-surface"}`}
          >
            <span className="block font-display text-2xl font-extrabold tabular-nums">{board.rows.filter(FILTERS[key]).length}</span>
            <span className="block text-xs text-text-muted">{t(`filter.${key}`)}</span>
          </button>
        ))}
      </div>
      <div className="card overflow-hidden">
        {rows.length === 0 ? (
          <p className="p-6 text-sm text-text-muted">{t("nobody")}</p>
        ) : (
          <ul className="divide-y">
            {rows.map((row) => (
              <LiveRow key={row.employee.id} row={row} team={board.scope === "team"} />
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function LiveRow({ row, team }: { row: BoardRow; team: boolean }) {
  const t = useTranslations("attendance");
  const format = useFormat();
  const { can } = useCan();
  const [photo, setPhoto] = useState(false);
  const e = row.employee;
  const avatar = !e.hasPhoto ? null : can("HR", "VIEW") ? api.hr.photoUrl(e.id) : team ? api.hr.teamPhotoUrl(e.id) : null;
  return (
    <li className="flex flex-wrap items-center gap-3 px-5 py-3.5">
      <EmployeeAvatar employee={e} src={avatar} />
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-sm font-semibold">
          {e.name} <span className="ml-1 text-xs font-normal text-text-faint">{e.employeeNumber}</span>
        </p>
        <p className="truncate text-xs text-text-muted">
          {[e.jobTitle, e.department?.name, row.schedule ? `${row.schedule.start}–${row.schedule.end}` : null].filter(Boolean).join(" · ")}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {(row.lateMinutes ?? 0) > 0 && row.status !== "LATE" && <Badge tone="warning">{t("lateBy", { minutes: row.lateMinutes! })}</Badge>}
        {row.breakAlert && <Badge tone="warning">{t(`breakAlert.${row.breakAlert}`)}</Badge>}
        {row.placeIssue && <Badge tone="warning">{t(`place.${row.placeIssue}`)}</Badge>}
        {row.missingClockOuts.length > 0 && <Badge tone="error">{t("missingCount", { count: row.missingClockOuts.length })}</Badge>}
        {row.pendingCorrections > 0 && <Badge tone="info">{t("pendingCount", { count: row.pendingCorrections })}</Badge>}
        <Badge tone={BOARD_TONE[row.status]}>{row.status === "LATE" ? t("lateBy", { minutes: row.lateMinutes ?? 0 }) : t(`board.${row.status}`)}</Badge>
      </div>
      <span className="w-28 text-right text-xs text-text-muted">{row.since ? t("since", { time: format.timeIn(row.since, row.timeZone) }) : ""}</span>
      {row.photoEventId && (
        <button type="button" onClick={() => setPhoto(true)} aria-label={t("photoOf", { name: e.name })} className="flex-none overflow-hidden rounded-lg border hover:border-brand/50">
          {/* eslint-disable-next-line @next/next/no-img-element -- served by the API with the session cookie */}
          <img src={api.hr.attendancePhotoUrl(row.photoEventId)} alt="" loading="lazy" className="h-10 w-12 object-cover" />
        </button>
      )}
      {photo && row.photoEventId && (
        <Modal open onClose={() => setPhoto(false)} title={e.name}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={api.hr.attendancePhotoUrl(row.photoEventId)} alt={t("photoOf", { name: e.name })} className="w-full rounded-xl" />
        </Modal>
      )}
    </li>
  );
}

// ---- History ----

function History({ board, onChanged }: { board: AttendanceBoard; onChanged: () => void }) {
  const t = useTranslations("attendance");
  const format = useFormat();
  const [from, setFrom] = useState(isoDay(6));
  const [to, setTo] = useState(isoDay());
  const [employeeId, setEmployeeId] = useState("");
  const days = useLoad(() => api.hr.attendanceDays({ from, to, employeeId: employeeId || undefined }), [from, to, employeeId]);
  const [fixing, setFixing] = useState<{ employee: { id: string; name: string }; date?: string; timeZone: string; day?: AttendanceDay } | null>(null);
  const chosen = board.rows.find((row) => row.employee.id === employeeId);

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-end gap-3 border-b p-4">
        <Field htmlFor="history-employee" label={t("employee")}>
          <Select id="history-employee" value={employeeId} onChange={setEmployeeId}>
            <option value="">{t("everyone")}</option>
            {board.rows.map((row) => (
              <option key={row.employee.id} value={row.employee.id}>
                {row.employee.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field htmlFor="history-from" label={t("from")}>
          <DateInput id="history-from" value={from} onChange={(v) => v && setFrom(v)} />
        </Field>
        <Field htmlFor="history-to" label={t("to")}>
          <DateInput id="history-to" value={to} onChange={(v) => v && setTo(v)} />
        </Field>
        {chosen?.canCorrect && (
          <button type="button" className="btn btn-outline btn-sm mb-1 ml-auto" onClick={() => setFixing({ employee: { id: chosen.employee.id, name: chosen.employee.name }, timeZone: chosen.timeZone })}>
            <Icon name="pencil" className="h-4 w-4" />
            {t("correctDay")}
          </button>
        )}
      </div>
      {days.error ? (
        <div className="p-4">
          <ErrorNotice message={days.error.status === 400 ? t("rangeError") : days.error.message} onRetry={days.reload} />
        </div>
      ) : !days.data ? (
        <LoadingRows rows={5} />
      ) : days.data.length === 0 ? (
        <EmptyState icon="clock" title={t("noHistory")} />
      ) : (
        <ul className="divide-y">
          {days.data.map((day) => (
            <li key={`${day.employee.id}-${day.workDate}`} className="flex flex-col gap-2 px-5 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">{day.employee.name}</span>
                <span className="text-sm text-text-muted">{format.date(day.workDate)}</span>
                <DayFlags day={day} />
                {day.canCorrect && (
                  <button type="button" className="btn btn-ghost btn-sm ml-auto" onClick={() => setFixing({ employee: day.employee, date: day.workDate, timeZone: day.timeZone, day })}>
                    <Icon name="pencil" className="h-4 w-4" />
                    {t("correct")}
                  </button>
                )}
              </div>
              <DayEvents day={day} />
            </li>
          ))}
        </ul>
      )}
      {fixing && (
        <CorrectionDialog
          mode="record"
          employee={fixing.employee}
          date={fixing.date}
          timeZone={fixing.timeZone}
          loadDay={async (date) => fixing.day ?? (await api.hr.attendanceDays({ from: date, to: date, employeeId: fixing.employee.id }))[0]}
          onClose={() => setFixing(null)}
          onDone={() => {
            setFixing(null);
            void days.reload();
            onChanged();
          }}
        />
      )}
    </div>
  );
}

// ---- Corrections ----

function Corrections({ onChanged }: { onChanged: () => void }) {
  const t = useTranslations("attendance");
  const [view, setView] = useState<"pending" | "all">("pending");
  const list = useLoad(() => api.hr.corrections(view), [view]);
  const [deciding, setDeciding] = useState<{ correction: AttendanceCorrection; status: "APPROVED" | "REFUSED" } | null>(null);
  return (
    <div className="card overflow-hidden">
      <div className="flex gap-1 border-b px-3 pt-2" role="tablist">
        {(["pending", "all"] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={view === v}
            onClick={() => setView(v)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${view === v ? "border-brand text-text" : "border-transparent text-text-muted hover:text-text"}`}
          >
            {t(`correctionViews.${v}`)}
          </button>
        ))}
      </div>
      {list.error ? (
        <div className="p-4">
          <ErrorNotice message={list.error.message} onRetry={list.reload} />
        </div>
      ) : !list.data ? (
        <LoadingRows rows={3} />
      ) : list.data.length === 0 ? (
        <EmptyState icon="check" title={view === "pending" ? t("noPending") : t("noCorrections")} />
      ) : (
        <ul className="divide-y">
          {list.data.map((c) => (
            <li key={c.id} className="flex flex-wrap items-start gap-3 px-5 py-4">
              <CorrectionDetails correction={c} showName />
              {c.canDecide && (
                <span className="flex gap-2">
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setDeciding({ correction: c, status: "REFUSED" })}>
                    {t("refuse")}
                  </button>
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setDeciding({ correction: c, status: "APPROVED" })}>
                    {t("approve")}
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {deciding && (
        <DecideDialog
          {...deciding}
          onClose={() => setDeciding(null)}
          onDone={() => {
            setDeciding(null);
            void list.reload();
            onChanged();
          }}
        />
      )}
    </div>
  );
}

function DecideDialog({ correction, status, onClose, onDone }: { correction: AttendanceCorrection; status: "APPROVED" | "REFUSED"; onClose: () => void; onDone: () => void }) {
  const t = useTranslations("attendance");
  const tc = useTranslations("common");
  const [note, setNote] = useState("");
  const form = useSubmit();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const done = await form.submit(() => api.hr.decideCorrection(correction.id, { status, note }));
    if (done) onDone();
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={status === "APPROVED" ? t("approveTitle") : t("refuseTitle")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="decide-form" className={status === "APPROVED" ? "btn btn-primary" : "btn btn-danger-outline"} disabled={form.pending}>
            {form.pending ? tc("working") : status === "APPROVED" ? t("approve") : t("refuse")}
          </button>
        </>
      }
    >
      <form id="decide-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.errorFor("changes") ?? form.errorFor("status") ?? form.formError} />
        <CorrectionDetails correction={correction} showName />
        <Field htmlFor="decide-note" label={t("noteToEmployee")} optionalLabel={tc("optional")}>
          <Textarea id="decide-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

// ---- Work locations ----

function Locations({ people }: { people: BoardRow[] }) {
  const t = useTranslations("attendance");
  const tc = useTranslations("common");
  const { can } = useCan();
  const canEdit = can("ATTENDANCE", "EDIT");
  const list = useLoad(() => api.hr.workLocations(), []);
  const [editing, setEditing] = useState<WorkLocation | "new" | null>(null);
  const [deleting, setDeleting] = useState<WorkLocation | null>(null);
  const removal = useSubmit();

  async function remove() {
    if (!deleting) return;
    const done = await removal.submit(async () => {
      await api.hr.removeWorkLocation(deleting.id);
      return true;
    });
    if (done) {
      setDeleting(null);
      void list.reload();
    }
  }

  const add = canEdit && (
    <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing("new")}>
      <Icon name="plus" className="h-4 w-4" />
      {t("addLocation")}
    </button>
  );
  return (
    <Section title={t("locations")} actions={add}>
      <p className="-mt-2 mb-4 text-sm text-text-muted">{t("locationsIntro")}</p>
      {list.error ? (
        <ErrorNotice message={list.error.message} onRetry={list.reload} />
      ) : !list.data ? (
        <LoadingRows rows={2} />
      ) : list.data.length === 0 ? (
        <EmptyState icon="pin" title={t("noLocations")} body={t("noLocationsBody")} />
      ) : (
        <ul className="divide-y">
          {list.data.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                  {l.name}
                  <Badge tone={l.employee ? "info" : "neutral"}>{l.employee ? t("remoteOf", { name: l.employee.name }) : t("office")}</Badge>
                  {!l.isActive && <Badge>{t("inactive")}</Badge>}
                </p>
                <p className="text-xs tabular-nums text-text-muted">
                  {l.latitude.toFixed(5)}, {l.longitude.toFixed(5)} · {t("radiusValue", { meters: l.radiusMeters })}
                </p>
              </div>
              {canEdit && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(l)}>
                  <Icon name="pencil" className="h-4 w-4" />
                  {tc("edit")}
                </button>
              )}
              {can("ATTENDANCE", "MANAGE") && (
                <button type="button" className="btn btn-ghost btn-sm !px-2 text-error" aria-label={tc("delete")} onClick={() => setDeleting(l)}>
                  <Icon name="trash" className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <LocationDialog
          location={editing === "new" ? null : editing}
          people={people}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void list.reload();
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t("deleteLocation", { name: deleting?.name ?? "" })}
        body={t("deleteLocationBody")}
        confirmLabel={tc("delete")}
        pending={removal.pending}
        error={removal.formError}
        onConfirm={() => void remove()}
        onClose={() => setDeleting(null)}
      />
    </Section>
  );
}

function LocationDialog({ location, people, onClose, onSaved }: { location: WorkLocation | null; people: BoardRow[]; onClose: () => void; onSaved: () => void }) {
  const t = useTranslations("attendance");
  const tc = useTranslations("common");
  const form = useSubmit();
  const [values, setValues] = useState({
    name: location?.name ?? "",
    latitude: location ? String(location.latitude) : "",
    longitude: location ? String(location.longitude) : "",
    radiusMeters: String(location?.radiusMeters ?? 150),
    employeeId: location?.employee?.id ?? "",
    isActive: location?.isActive ?? true,
  });
  const [locating, setLocating] = useState(false);
  const [noPosition, setNoPosition] = useState(false);
  const set = (patch: Partial<typeof values>) => setValues((all) => ({ ...all, ...patch }));

  function here() {
    setNoPosition(false);
    if (!navigator.geolocation) return setNoPosition(true);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        set({ latitude: coords.latitude.toFixed(6), longitude: coords.longitude.toFixed(6) });
      },
      () => {
        setLocating(false);
        setNoPosition(true);
      },
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const input = { ...values, radiusMeters: Number(values.radiusMeters), employeeId: values.employeeId || null };
    const saved = await form.submit(() => (location ? api.hr.updateWorkLocation(location.id, input) : api.hr.createWorkLocation(input)));
    if (saved) onSaved();
  }

  // The employee it belongs to may no longer be on the board (suspended, left): keep them in the list.
  const options = people.map((row) => ({ id: row.employee.id, name: row.employee.name }));
  if (location?.employee && !options.some((o) => o.id === location.employee!.id)) options.push(location.employee);

  return (
    <Modal
      open
      onClose={onClose}
      title={location ? t("editLocation") : t("addLocation")}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {tc("cancel")}
          </button>
          <button type="submit" form="location-form" className="btn btn-primary" disabled={form.pending}>
            {form.pending ? tc("saving") : tc("save")}
          </button>
        </>
      }
    >
      <form id="location-form" onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <FormError message={form.formError} />
        <Field htmlFor="location-name" label={t("locationName")} error={form.errorFor("name")}>
          <Input id="location-name" value={values.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} invalid={!!form.errorFor("name")} />
        </Field>
        <Field htmlFor="location-for" label={t("locationFor")} hint={t("locationForHint")} error={form.errorFor("employeeId")}>
          <Select id="location-for" value={values.employeeId} onChange={(v) => set({ employeeId: v })}>
            <option value="">{t("office")}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {t("remoteOf", { name: o.name })}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field htmlFor="location-lat" label={t("latitude")} error={form.errorFor("latitude")}>
            <Input id="location-lat" inputMode="decimal" value={values.latitude} placeholder="36.15398" onChange={(e) => set({ latitude: e.target.value })} invalid={!!form.errorFor("latitude")} />
          </Field>
          <Field htmlFor="location-lng" label={t("longitude")} error={form.errorFor("longitude")}>
            <Input id="location-lng" inputMode="decimal" value={values.longitude} placeholder="-95.99277" onChange={(e) => set({ longitude: e.target.value })} invalid={!!form.errorFor("longitude")} />
          </Field>
        </div>
        <div>
          <button type="button" className="btn btn-outline btn-sm" onClick={here} disabled={locating}>
            <Icon name="pin" className="h-4 w-4" />
            {locating ? tc("working") : t("useMyPosition")}
          </button>
          {noPosition && <p className="field-error mt-2">{t("noPosition")}</p>}
        </div>
        <Field htmlFor="location-radius" label={t("radius")} hint={t("radiusHint")} error={form.errorFor("radiusMeters")}>
          <Input id="location-radius" type="number" min={30} max={50000} value={values.radiusMeters} onChange={(e) => set({ radiusMeters: e.target.value })} invalid={!!form.errorFor("radiusMeters")} />
        </Field>
        <label className="checkbox-row">
          <input type="checkbox" checked={values.isActive} onChange={(e) => set({ isActive: e.target.checked })} />
          {t("locationActive")}
        </label>
      </form>
    </Modal>
  );
}

// ---- Timesheets ----

/** One pay frequency's period: everyone's totals, what blocks approval, and each timesheet to open and approve. */
function Timesheets() {
  const t = useTranslations("timesheets");
  const th = useTranslations("hr");
  const hours = useHours();
  const [url, setUrl] = useUrlState({ frequency: "BIWEEKLY", period: "" });
  const frequency = url.frequency as PayFrequency;
  const list = useLoad(() => api.hr.timesheets({ frequency, period: url.period || undefined }), [frequency, url.period]);
  const [open, setOpen] = useState<string | null>(null);
  const d = list.data;
  const waiting = d?.rows.filter((r) => r.canApprove).length ?? 0;
  // Nobody paid at this frequency: show one that is used.
  useEffect(() => {
    if (d && d.frequencies.length && !d.frequencies.includes(frequency)) setUrl({ frequency: d.frequencies[0]!, period: "" });
  }, [d, frequency, setUrl]);

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-end gap-3 border-b p-4">
        <Field htmlFor="ts-frequency" label={th("fields.payFrequency")}>
          <Select id="ts-frequency" value={frequency} onChange={(v) => setUrl({ frequency: v, period: "" })}>
            {PAY_FREQUENCIES.filter((f) => !d || d.frequencies.includes(f) || f === frequency).map((f) => (
              <option key={f} value={f}>
                {th(`payFrequency.${f}`)}
              </option>
            ))}
          </Select>
        </Field>
        {d && (
          <Field htmlFor="ts-period" label={t("period")}>
            <PeriodSelect id="ts-period" periods={d.periods} value={d.period.start} onChange={(v) => setUrl({ period: v })} />
          </Field>
        )}
        {waiting > 0 && <p className="mb-2 text-sm text-text-muted">{t("readyCount", { count: waiting })}</p>}
      </div>
      {list.error ? (
        <div className="p-4">
          <ErrorNotice message={list.error.message} onRetry={list.reload} />
        </div>
      ) : !d ? (
        <LoadingRows rows={5} />
      ) : d.rows.length === 0 ? (
        <EmptyState icon="clock" title={t("nobody")} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[48rem] text-sm">
            <thead>
              <tr className="border-b text-left text-xs uppercase tracking-wide text-text-faint">
                <th className="px-5 py-3 font-semibold">{t("employee")}</th>
                <th className="px-3 py-3 text-right font-semibold">{t("totals.worked")}</th>
                <th className="px-3 py-3 text-right font-semibold">{t("totals.regular")}</th>
                <th className="px-3 py-3 text-right font-semibold">{t("totals.overtime")}</th>
                <th className="px-3 py-3 text-right font-semibold">{t("totals.paidLeave")}</th>
                <th className="px-3 py-3 font-semibold">{t("toCheck")}</th>
                <th className="px-3 py-3 font-semibold">{t("statusLabel")}</th>
                <th className="px-5 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {d.rows.map((row) => (
                <tr key={row.employee.id} className="hover:bg-surface-2/40">
                  <td className="px-5 py-3">
                    <span className="font-semibold">{row.employee.name}</span>
                    <span className="block text-xs text-text-muted">{[row.employee.jobTitle, row.employee.overtimeExempt ? t("exemptShort") : null].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td className="px-3 py-3 text-right font-semibold tabular-nums">{hours(row.totals.workedMinutes, "0 h")}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{hours(row.totals.regularMinutes)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{hours(row.totals.overtimeMinutes + row.totals.doubleMinutes)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{hours(row.totals.paidLeaveMinutes)}</td>
                  <td className="px-3 py-3">
                    <span className="flex flex-wrap gap-1">
                      {row.blockers.filter((b) => b !== "NOT_OVER").map((b) => (
                        <Badge key={b} tone={b === "MISSING_PUNCH" ? "error" : "info"}>
                          {t(`blockerShort.${b}`)}
                        </Badge>
                      ))}
                      {row.totals.flaggedDays > 0 && <Badge tone="warning">{t("flaggedDays", { count: row.totals.flaggedDays })}</Badge>}
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    <TimesheetStatusBadge status={row.status} />
                  </td>
                  <td className="px-5 py-3 text-right">
                    <button type="button" className={`btn btn-sm ${row.canApprove ? "btn-primary" : "btn-ghost"}`} onClick={() => setOpen(row.employee.id)}>
                      {row.canApprove ? t("review") : t("open")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && d && <TimesheetDialog employeeId={open} period={d.period.start} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </div>
  );
}
