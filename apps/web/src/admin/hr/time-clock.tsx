"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import type { AttendanceKind, MyAttendance } from "@kouland/contracts";
import { Icon } from "@kouland/ui";
import { useFormat, useLoad, useSubmit } from "@/admin/hooks";
import { Badge, ErrorNotice, FormError, LoadingRows, Modal, type Tone } from "@/admin/ui";
import { api } from "@/lib/api";
import { CorrectionDetails, CorrectionDialog, DayEvents, DayFlags } from "./attendance-ui";
import { Section } from "./hr-ui";
import { PrivacyNoticeDialog } from "./privacy-notice";

const STATE_TONE: Record<MyAttendance["state"], Tone> = { OUT: "neutral", WORKING: "success", MEAL: "info", BREAK: "info" };
/** The button people use most in each state; the others are outlined. */
const isPrimary = (kind: AttendanceKind) => kind === "CLOCK_IN" || kind === "MEAL_END" || kind === "BREAK_END";
const REFRESH_MS = 60_000;

/** My HR: the time clock, or the person's correction requests. */
export function TimeClock({ part }: { part: "clock" | "corrections" }) {
  const t = useTranslations("attendance");
  const tq = useTranslations("portal");
  const tp = useTranslations("privacyNotice");
  const [reading, setReading] = useState(false);
  const format = useFormat();
  const mine = useLoad(() => api.hr.myAttendance(), []);
  const [punching, setPunching] = useState<AttendanceKind | null>(null);
  const [fixing, setFixing] = useState<{ date?: string } | null>(null);
  const cancel = useSubmit();

  // Another device may have punched, or the shift may have expired: look again now and then.
  const { reload } = mine;
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void reload();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);

  if (mine.error && !mine.data) return <ErrorNotice message={mine.error.message} onRetry={mine.reload} />;
  if (!mine.data) {
    return (
      <Section title={t("clock")}>
        <LoadingRows rows={2} />
      </Section>
    );
  }
  const d = mine.data;
  const pending = d.corrections.filter((c) => c.status === "PENDING");
  const recent = d.corrections.filter((c) => c.status === "PENDING" || c.status === "REFUSED" || c.status === "APPROVED").slice(0, 5);
  const needsFix = d.days.find((day) => day.missingClockOut && !pending.some((c) => c.workDate === day.workDate));

  return (
    <>
      {part === "clock" && (
        <Section title={t("clock")} actions={<Badge tone={STATE_TONE[d.state]}>{t(`state.${d.state}`)}</Badge>}>
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
            <div>
              <ServerClock now={d.now} timeZone={d.timeZone} />
              <p className="mt-1 text-sm text-text-muted">
                {d.since ? t("since", { time: format.timeIn(d.since, d.timeZone) }) : d.schedule ? t("todaySchedule", { start: d.schedule.start, end: d.schedule.end }) : t("noScheduleToday")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {d.allowed.map((kind) => (
                <button key={kind} type="button" className={`btn ${isPrimary(kind) ? "btn-primary" : "btn-outline"}`} onClick={() => setPunching(kind)}>
                  {t(`action_.${kind}`)}
                </button>
              ))}
            </div>
          </div>
          {d.notice.accepted && (
            <button type="button" className="mt-3 text-xs font-semibold text-text-muted hover:text-brand-text hover:underline" onClick={() => setReading(true)}>
              {tp("title")}
            </button>
          )}
          {!d.canClock && <p className="mt-4 rounded-lg bg-surface-2 px-3 py-2 text-sm">{t("cannotClock")}</p>}
          {needsFix && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
              <span>{t("forgotClockOut", { date: format.date(needsFix.workDate) })}</span>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setFixing({ date: needsFix.workDate })}>
                {t("askCorrection")}
              </button>
            </div>
          )}
        </Section>
      )}

      {part === "corrections" && (
        <Section
          title={t("myCorrections")}
          actions={
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setFixing({})}>
              <Icon name="pencil" className="h-4 w-4" />
              {t("askCorrection")}
            </button>
          }
        >
          <p className="-mt-2 mb-2 text-sm text-text-muted">{tq("correctionsHint")}</p>
          {recent.length > 0 && (
            <>
              <FormError message={cancel.formError} />
              <ul className="divide-y">
                {recent.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-start gap-3 py-3">
                    <CorrectionDetails correction={c} />
                    {c.status === "PENDING" && (
                      <button
                        type="button"
                        className="text-xs font-semibold text-brand-text hover:underline"
                        disabled={cancel.pending}
                        onClick={() =>
                          void cancel
                            .submit(async () => {
                              await api.hr.cancelCorrection(c.id);
                              return true;
                            })
                            .then((ok) => {
                              if (ok) void mine.reload();
                            })
                        }
                      >
                        {t("withdraw")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Section>
      )}

      {reading && <PrivacyNoticeDialog notice={d.notice} onClose={() => setReading(false)} />}
      {/* The notice first; once accepted, the punch goes on. */}
      {punching && !d.notice.accepted && <PrivacyNoticeDialog notice={d.notice} onClose={() => setPunching(null)} onAccepted={mine.setData} />}
      {punching && d.notice.accepted && (
        <PunchDialog
          kind={punching}
          onClose={() => {
            setPunching(null);
            // After a refusal (e.g. already clocked in on another device) show where things really stand.
            void mine.reload();
          }}
          onDone={(next) => {
            mine.setData(next);
            setPunching(null);
          }}
          onNoCamera={() => {
            setPunching(null);
            setFixing({});
          }}
        />
      )}
      {fixing && (
        <CorrectionDialog
          mode="request"
          date={fixing.date}
          timeZone={d.timeZone}
          loadDay={(date) => Promise.resolve(d.days.find((day) => day.workDate === date))}
          onClose={() => setFixing(null)}
          onDone={() => {
            setFixing(null);
            void mine.reload();
          }}
        />
      )}
    </>
  );
}

/** The server's time, ticking: what a punch will record, whatever the device's clock says. */
function ServerClock({ now, timeZone }: { now: string; timeZone: string }) {
  const format = useFormat();
  const [time, setTime] = useState(now);
  useEffect(() => {
    const offset = Date.parse(now) - Date.now();
    const tick = () => setTime(new Date(Date.now() + offset).toISOString());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [now]);
  return (
    <p className="font-display text-4xl font-extrabold tabular-nums tracking-tight">
      {format.timeIn(time, timeZone)}
      <span className="ml-2 align-middle text-xs font-medium text-text-faint">{timeZone.replace(/_/g, " ")}</span>
    </p>
  );
}

type CameraProblem = "denied" | "none" | "busy" | "unsupported";

const PHOTO_WIDTH = 640;
const POSITION_TIMEOUT_MS = 10_000;

/** The position when the person allows it, or null. Never holds up the punch for more than ten seconds. */
function currentPosition(): Promise<GeolocationCoordinates | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    // The browser's own timeout does not run while it asks the person, so ours does.
    const timer = setTimeout(() => resolve(null), POSITION_TIMEOUT_MS + 5_000);
    const finish = (value: GeolocationCoordinates | null) => {
      clearTimeout(timer);
      resolve(value);
    };
    navigator.geolocation.getCurrentPosition(
      (position) => finish(position.coords),
      () => finish(null),
      { enableHighAccuracy: true, timeout: POSITION_TIMEOUT_MS, maximumAge: 60_000 },
    );
  });
}

/** Live camera, then a check of the photo, then the punch. There is no way to choose a file. */
function PunchDialog({ kind, onClose, onDone, onNoCamera }: { kind: AttendanceKind; onClose: () => void; onDone: (next: MyAttendance) => void; onNoCamera: () => void }) {
  const t = useTranslations("attendance");
  const tc = useTranslations("common");
  const form = useSubmit();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const position = useRef<Promise<GeolocationCoordinates | null> | null>(null);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [attempt, setAttempt] = useState(0);

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  }, []);

  useEffect(() => {
    position.current = currentPosition();
  }, []);

  // The camera runs while there is no photo yet, and is switched off as soon as one is taken or the dialog closes.
  useEffect(() => {
    if (photo) return;
    let cancelled = false;
    setReady(false);
    setProblem(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setProblem("unsupported");
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 } }, audio: false })
      .then((media) => {
        if (cancelled) {
          media.getTracks().forEach((track) => track.stop());
          return;
        }
        stream.current = media;
        if (video.current) {
          video.current.srcObject = media;
          void video.current.play().catch(() => undefined);
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const name = error instanceof DOMException ? error.name : "";
        setProblem(name === "NotAllowedError" || name === "SecurityError" ? "denied" : name === "NotFoundError" || name === "OverconstrainedError" ? "none" : "busy");
      });
    return () => {
      cancelled = true;
      stop();
    };
  }, [photo, attempt, stop]);

  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    [photo],
  );

  function take() {
    const source = video.current;
    if (!source?.videoWidth) return;
    const scale = Math.min(1, PHOTO_WIDTH / source.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(source.videoWidth * scale);
    canvas.height = Math.round(source.videoHeight * scale);
    canvas.getContext("2d")?.drawImage(source, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (blob) setPhoto({ blob, url: URL.createObjectURL(blob) });
      },
      "image/jpeg",
      0.8,
    );
  }

  async function send() {
    if (!photo) return;
    const done = await form.submit(async () => {
      const coords = await position.current;
      return api.hr.punch({ kind, latitude: coords?.latitude, longitude: coords?.longitude, accuracy: coords?.accuracy }, photo.blob);
    });
    if (done) onDone(done);
  }

  const error = form.errorFor("kind") ?? form.errorFor("file") ?? form.formError;
  return (
    <Modal
      open
      onClose={onClose}
      title={t(`action_.${kind}`)}
      footer={
        problem ? (
          <>
            <button type="button" className="btn btn-ghost" onClick={onNoCamera}>
              {t("askCorrection")}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setAttempt(attempt + 1)}>
              {tc("retry")}
            </button>
          </>
        ) : photo ? (
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setPhoto(null)} disabled={form.pending}>
              {t("retake")}
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void send()} disabled={form.pending}>
              {form.pending ? tc("working") : t("confirm", { action: t(`action_.${kind}`) })}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-primary" onClick={take} disabled={!ready}>
            {t("takePhoto")}
          </button>
        )
      }
    >
      <div className="flex flex-col gap-4">
        <FormError message={error} />
        {problem ? (
          <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
            <p className="font-semibold">{t(`camera.${problem}`)}</p>
            <p className="mt-1 text-text-muted">{t(`cameraHelp.${problem}`)}</p>
          </div>
        ) : (
          <div className="relative h-[min(20rem,45vh)] overflow-hidden rounded-xl bg-black">
            {photo ? (
              // eslint-disable-next-line @next/next/no-img-element -- a photo just taken, not a file on the server
              <img src={photo.url} alt={t("photoTaken")} className="h-full w-full -scale-x-100 object-contain" />
            ) : (
              <>
                <video ref={video} playsInline muted onLoadedData={() => setReady(true)} className="h-full w-full -scale-x-100 object-contain" />
                {!ready && <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-white/80">{t("cameraStarting")}</p>}
              </>
            )}
          </div>
        )}
        <p className="text-xs text-text-muted">{t("privacy")}</p>
      </div>
    </Modal>
  );
}
