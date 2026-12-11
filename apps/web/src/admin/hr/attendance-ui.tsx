"use client";

import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import {
  ATTENDANCE_KINDS,
  CORRECTION_REASONS,
  zonedToIso,
  type AttendanceCorrection,
  type AttendanceDay,
  type AttendanceEvent,
  type AttendanceKind,
  type BoardStatus,
  type CorrectionInput,
} from "@kouland/contracts";
import { Field, Icon, Textarea } from "@kouland/ui";
import { DateInput } from "@/components/date-input";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { Badge, DetailList, FormError, LoadingRows, Modal, Select, type Tone } from "@/admin/ui";
import { api } from "@/lib/api";

export const BOARD_TONE: Record<BoardStatus, Tone> = {
  WORKING: "success",
  MEAL: "info",
  BREAK: "info",
  LATE: "warning",
  ABSENT: "error",
  EXPECTED: "neutral",
  FINISHED: "neutral",
  ON_LEAVE: "info",
  DAY_OFF: "neutral",
  NOT_IN: "neutral",
};
const CORRECTION_TONE: Record<AttendanceCorrection["status"], Tone> = { PENDING: "warning", APPROVED: "success", REFUSED: "error", CANCELLED: "neutral" };

/** "14:05" and "2026-12-10" of an instant in a time zone, for form fields. */
function wallClock(iso: string, timeZone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** A day's punches as buttons that open the details (photo, place, device). Replaced ones are struck through. */
export function DayEvents({ day }: { day: AttendanceDay }) {
  const t = useTranslations("attendance");
  const format = useFormat();
  const [open, setOpen] = useState<AttendanceEvent | null>(null);
  return (
    <>
      <ul className="flex flex-wrap gap-1.5">
        {day.events.map((event) => {
          const flagged = !event.voided && (event.placeStatus === "OUTSIDE" || event.placeStatus === "UNKNOWN");
          return (
            <li key={event.id}>
              <button
                type="button"
                onClick={() => setOpen(event)}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs hover:border-brand/50 ${event.voided ? "text-text-faint line-through" : flagged ? "border-warning/50" : ""}`}
              >
                {flagged && <Icon name="pin" className="h-3.5 w-3.5 text-warning" />}
                <span className="text-text-muted">{t(`kind.${event.kind}`)}</span>
                <span className="font-semibold tabular-nums">{format.timeIn(event.at, day.timeZone)}</span>
                {event.corrected && !event.voided && <Icon name="pencil" className="h-3 w-3 text-text-faint" />}
              </button>
            </li>
          );
        })}
      </ul>
      {open && <EventDialog event={open} name={day.employee.name} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Late, missing clock-out and corrected marks of a day. */
export function DayFlags({ day }: { day: AttendanceDay }) {
  const t = useTranslations("attendance");
  return (
    <>
      {day.lateMinutes !== null && day.lateMinutes > 0 && <Badge tone="warning">{t("lateBy", { minutes: day.lateMinutes })}</Badge>}
      {day.missingClockOut && <Badge tone="error">{t("missingClockOut")}</Badge>}
      {day.events.some((e) => !e.voided && e.placeStatus === "OUTSIDE") && <Badge tone="warning">{t("place.OUTSIDE")}</Badge>}
    </>
  );
}

function EventDialog({ event, name, onClose }: { event: AttendanceEvent; name: string; onClose: () => void }) {
  const t = useTranslations("attendance");
  const tc = useTranslations("common");
  const format = useFormat();
  const place = event.placeStatus
    ? `${t(`place.${event.placeStatus}`)}${event.placeName ? ` · ${t("placeNear", { name: event.placeName, meters: event.placeDistance ?? 0 })}` : ""}`
    : null;
  return (
    <Modal
      open
      onClose={onClose}
      title={`${name} · ${t(`kind.${event.kind}`)}`}
      footer={
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          {tc("close")}
        </button>
      }
    >
      <div className="flex flex-col gap-5">
        {event.voided && <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm">{t("voidedNote")}</p>}
        {event.hasPhoto ? (
          // eslint-disable-next-line @next/next/no-img-element -- served by the API with the session cookie
          <img src={api.hr.attendancePhotoUrl(event.id)} alt={t("photoOf", { name })} className="mx-auto max-h-80 w-full rounded-xl bg-surface-2 object-contain" />
        ) : (
          <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm text-text-muted">{event.corrected ? t("addedByCorrection") : t("noPhoto")}</p>
        )}
        <DetailList
          items={[
            { label: t("time"), value: `${format.dateTimeIn(event.at, event.timeZone)} (${event.timeZone})` },
            { label: t("placeLabel"), value: place },
            { label: t("coordinates"), value: event.latitude !== null ? `${event.latitude.toFixed(5)}, ${event.longitude!.toFixed(5)}${event.accuracy ? ` (± ${Math.round(event.accuracy)} m)` : ""}` : null },
            { label: t("device"), value: event.device },
            { label: t("ip"), value: event.ip },
          ]}
        />
      </div>
    </Modal>
  );
}

/** One correction: who, which day, what changes, why. */
export function CorrectionDetails({ correction: c, showName }: { correction: AttendanceCorrection; showName?: boolean }) {
  const t = useTranslations("attendance");
  const format = useFormat();
  const time = (iso: string | null) => (iso ? format.timeIn(iso, c.timeZone) : "—");
  return (
    <div className="min-w-0 flex-1 text-sm">
      <p className="flex flex-wrap items-center gap-2 font-semibold">
        {showName && <span>{c.employee.name}</span>}
        <span className={showName ? "font-normal text-text-muted" : ""}>{format.date(c.workDate)}</span>
        <Badge tone={CORRECTION_TONE[c.status]}>{t(`correctionStatus.${c.status}`)}</Badge>
      </p>
      <ul className="mt-1 text-xs text-text-muted">
        {c.changes.map((change, i) => (
          <li key={i}>
            {change.type === "ADD"
              ? t("changeAdd", { kind: t(`kind.${change.kind}`), time: time(change.at) })
              : change.type === "MOVE"
                ? t("changeMove", { kind: t(`kind.${change.kind}`), from: time(change.from), time: time(change.at) })
                : t("changeRemove", { kind: t(`kind.${change.kind}`), from: time(change.from) })}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs italic text-text-muted">
        {t(`reason.${c.reason}`)}: “{c.explanation}”
      </p>
      {c.decidedBy && (
        <p className="mt-1 text-xs text-text-faint">
          {t("decidedBy", { name: c.decidedBy, date: format.date(c.decidedAt) })}
          {c.decisionNote ? ` · ${c.decisionNote}` : ""}
        </p>
      )}
    </div>
  );
}

interface Row {
  key: string;
  event: AttendanceEvent | null;
  kind: AttendanceKind;
  time: string;
  nextDay: boolean;
  removed: boolean;
}

/**
 * Fixes a day's punches: change a time, add one that is missing, remove a wrong one. `mode` "request" sends it to
 * the manager; "record" (managers and HR) applies it at once.
 */
export function CorrectionDialog({
  mode,
  employee,
  date: fixedDate,
  timeZone,
  loadDay,
  onClose,
  onDone,
}: {
  mode: "request" | "record";
  employee?: { id: string; name: string };
  /** Left out: the person chooses the day. */
  date?: string;
  timeZone: string;
  loadDay: (date: string) => Promise<AttendanceDay | undefined>;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations("attendance");
  const [date, setDate] = useState(fixedDate ?? wallClock(new Date().toISOString(), timeZone).date);
  const day = useLoad(() => loadDay(date), [date]);
  return (
    <Modal open onClose={onClose} wide title={mode === "request" ? t("requestTitle") : t("recordTitle", { name: employee?.name ?? "" })}>
      <div className="flex flex-col gap-5">
        {!fixedDate && (
          <Field htmlFor="correction-date" label={t("day")}>
            <DateInput id="correction-date" value={date} onChange={(v) => v && setDate(v)} />
          </Field>
        )}
        {day.loading ? (
          <LoadingRows rows={2} />
        ) : day.error ? (
          <FormError message={day.error.message} />
        ) : (
          <CorrectionForm key={date} mode={mode} employeeId={employee?.id} date={date} timeZone={day.data?.timeZone ?? timeZone} events={(day.data?.events ?? []).filter((e) => !e.voided)} onClose={onClose} onDone={onDone} />
        )}
      </div>
    </Modal>
  );
}

function CorrectionForm({
  mode,
  employeeId,
  date,
  timeZone,
  events,
  onClose,
  onDone,
}: {
  mode: "request" | "record";
  employeeId?: string;
  date: string;
  timeZone: string;
  events: AttendanceEvent[];
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations("attendance");
  const tc = useTranslations("common");
  const format = useFormat();
  const form = useSubmit();
  const [rows, setRows] = useState<Row[]>(() =>
    events.map((event) => {
      const wall = wallClock(event.at, timeZone);
      return { key: event.id, event, kind: event.kind, time: wall.time, nextDay: wall.date > date, removed: false };
    }),
  );
  const [added, setAdded] = useState(0);
  const [reason, setReason] = useState<(typeof CORRECTION_REASONS)[number]>("FORGOT");
  const [explanation, setExplanation] = useState("");
  const [nothing, setNothing] = useState(false);

  const patch = (key: string, change: Partial<Row>) => setRows((all) => all.map((row) => (row.key === key ? { ...row, ...change } : row)));
  const add = () => {
    setRows((all) => [...all, { key: `new-${added}`, event: null, kind: all.some((r) => r.kind === "CLOCK_IN" && !r.removed) ? "CLOCK_OUT" : "CLOCK_IN", time: "", nextDay: false, removed: false }]);
    setAdded(added + 1);
  };

  function changes(): CorrectionInput["changes"] {
    return rows.flatMap((row): CorrectionInput["changes"] => {
      if (row.event && row.removed) return [{ type: "REMOVE", eventId: row.event.id }];
      const at = row.time ? zonedToIso(row.nextDay ? nextDay(date) : date, row.time, timeZone) : "";
      if (!row.event) return [{ type: "ADD", kind: row.kind, at }];
      const before = wallClock(row.event.at, timeZone);
      return before.time === row.time && before.date > date === row.nextDay ? [] : [{ type: "MOVE", eventId: row.event.id, at }];
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const list = changes();
    setNothing(list.length === 0);
    if (list.length === 0) return;
    const input = { workDate: date, changes: list, reason, explanation };
    const done = await form.submit(() => (mode === "record" ? api.hr.recordCorrection({ ...input, employeeId: employeeId! }) : api.hr.requestCorrection(input)));
    if (done) onDone();
  }

  // Times left empty come back as changes.0.at and the like: show them on the list as a whole.
  const listError = form.errorFor("changes") ?? (rows.some((_, i) => form.errorFor(`changes.${i}.at`)) ? t("timeMissing") : undefined);

  return (
    <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
      <FormError message={listError ?? form.formError} />
      <fieldset>
        <legend className="mb-1 text-sm font-semibold">{t("timesOn", { date: format.date(date) })}</legend>
        <p className="mb-3 text-xs text-text-muted">{t("timesIn", { zone: timeZone })}</p>
        {rows.length === 0 && <p className="mb-3 text-sm text-text-muted">{t("noPunches")}</p>}
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li key={row.key} className={`flex flex-wrap items-center gap-2 ${row.removed ? "opacity-50" : ""}`}>
              {row.event ? (
                <span className={`w-44 text-sm ${row.removed ? "line-through" : ""}`}>{t(`kind.${row.kind}`)}</span>
              ) : (
                <span className="w-44">
                  <select className="select" aria-label={t("action")} value={row.kind} onChange={(e) => patch(row.key, { kind: e.target.value as AttendanceKind })}>
                    {ATTENDANCE_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {t(`kind.${kind}`)}
                      </option>
                    ))}
                  </select>
                </span>
              )}
              <input type="time" className="input !w-32" aria-label={`${t(`kind.${row.kind}`)}: ${t("time")}`} value={row.time} disabled={row.removed} onChange={(e) => patch(row.key, { time: e.target.value })} />
              <label className="checkbox-row text-xs">
                <input type="checkbox" checked={row.nextDay} disabled={row.removed} onChange={(e) => patch(row.key, { nextDay: e.target.checked })} />
                {t("nextDay")}
              </label>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => (row.event ? patch(row.key, { removed: !row.removed }) : setRows((all) => all.filter((r) => r.key !== row.key)))}
              >
                {row.removed ? t("keep") : t("remove")}
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="btn btn-outline btn-sm mt-3" onClick={add}>
          <Icon name="plus" className="h-4 w-4" />
          {t("addTime")}
        </button>
        {nothing && <p className="field-error mt-2">{t("nothingChanged")}</p>}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-[14rem_minmax(0,1fr)]">
        <Field htmlFor="correction-reason" label={t("reasonLabel")}>
          <Select id="correction-reason" value={reason} onChange={(v) => setReason(v as typeof reason)}>
            {CORRECTION_REASONS.map((r) => (
              <option key={r} value={r}>
                {t(`reason.${r}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field htmlFor="correction-explanation" label={t("explanation")} error={form.errorFor("explanation")}>
          <Textarea id="correction-explanation" rows={2} value={explanation} onChange={(e) => setExplanation(e.target.value)} />
        </Field>
      </div>
      <p className="text-xs text-text-muted">{mode === "request" ? t("requestHint") : t("recordHint")}</p>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          {tc("cancel")}
        </button>
        <button type="submit" className="btn btn-primary" disabled={form.pending}>
          {form.pending ? tc("working") : mode === "request" ? t("sendRequest") : t("applyCorrection")}
        </button>
      </div>
    </form>
  );
}
