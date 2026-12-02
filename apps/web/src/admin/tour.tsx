"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Icon } from "@kouland/ui";
import { useSession } from "./session";

/**
 * The tour's steps, in order. `target` is the `data-tour` name of the element to point at; a step without one, or
 * whose element is not on screen (the sidebar on a phone), shows as a card in the middle of the screen. `optional`
 * steps are left out for accounts that do not have that part (a menu item they cannot see).
 */
const STEPS: Array<{ id: string; target?: string; optional?: boolean }> = [
  { id: "welcome" },
  { id: "search", target: "search" },
  { id: "menu", target: "menu" },
  { id: "customers", target: "nav-customers", optional: true },
  { id: "sales", target: "nav-sales", optional: true },
  { id: "tickets", target: "nav-tickets", optional: true },
  { id: "agenda", target: "nav-agenda", optional: true },
  { id: "platforms", target: "platforms", optional: true },
  { id: "notifications", target: "notifications", optional: true },
  { id: "account", target: "account", optional: true },
  { id: "done" },
];
type Step = (typeof STEPS)[number];

/** What an account has done with the tour, kept in this browser. */
interface Progress {
  seen: string[];
  completed: boolean;
  /** "Hide guide": no launcher, until the tour is started again from the menu. */
  hidden: boolean;
}

const START_EVENT = "kouland-crm:tour";
const PROGRESS_KEY = "kouland-crm:tour:";
/** Earlier versions only remembered that the tour was done. */
const LEGACY_DONE_KEY = "kouland-crm:tour-done:";
const GAP = 12;
const PAD = 6;

/** Starts the tour from anywhere (the "Take the tour" button). */
export function startTour() {
  window.dispatchEvent(new Event(START_EVENT));
}

function visibleTarget(name: string | undefined): HTMLElement | null {
  if (!name) return null;
  for (const element of document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)) {
    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return element;
  }
  return null;
}

/** The steps this account has something to look at. An optional step counts when its element exists at all. */
function availableSteps(): Step[] {
  return STEPS.filter((step) => !step.optional || document.querySelector(`[data-tour="${step.target}"]`));
}

function loadProgress(userId: string): Progress | null {
  try {
    const saved = window.localStorage.getItem(PROGRESS_KEY + userId);
    if (saved) return JSON.parse(saved) as Progress;
    if (window.localStorage.getItem(LEGACY_DONE_KEY + userId)) return { seen: STEPS.map((step) => step.id), completed: true, hidden: false };
    return null;
  } catch {
    // Private mode: behave as if the tour was done, so it does not start on every visit.
    return { seen: [], completed: true, hidden: false };
  }
}

function saveProgress(userId: string, progress: Progress) {
  try {
    window.localStorage.setItem(PROGRESS_KEY + userId, JSON.stringify(progress));
  } catch {
    /* private mode */
  }
}

/**
 * A guided tour of the CRM: dims the screen, highlights one part at a time and explains it. It starts by itself the
 * first time an account opens the dashboard. Skipping it leaves a "Getting started" button at the bottom right with
 * the steps done and left, to continue later; it goes away once the tour is finished (or hidden). Arrow keys move
 * between steps, Esc pauses.
 */
export function Tour() {
  const t = useTranslations("tour");
  const { user } = useSession();
  const pathname = usePathname();
  const [progress, setProgressState] = useState<Progress | null | undefined>(undefined);
  const [steps, setSteps] = useState<Step[]>([]);
  const [running, setRunning] = useState(false);
  const [index, setIndex] = useState(0);
  const [panel, setPanel] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const launcher = useRef<HTMLDivElement>(null);
  const [cardPos, setCardPos] = useState<{ top: number; left: number } | null>(null);

  const setProgress = useCallback(
    (update: (previous: Progress) => Progress) =>
      setProgressState((previous) => {
        const next = update(previous ?? { seen: [], completed: false, hidden: false });
        saveProgress(user.id, next);
        return next;
      }),
    [user.id],
  );

  // Load this account's progress, and list its steps once the menu is on screen.
  useEffect(() => {
    setProgressState(loadProgress(user.id));
    setSteps(availableSteps());
  }, [user.id]);

  const start = useCallback(
    (at?: string) => {
      const list = availableSteps();
      setSteps(list);
      setIndex(Math.max(0, at ? list.findIndex((step) => step.id === at) : 0));
      setPanel(false);
      setRunning(true);
      setProgress((previous) => ({ ...previous, hidden: false }));
    },
    [setProgress],
  );

  /** Ends the tour. It counts as finished on the last step, or when every step has been seen. */
  const stop = useCallback(
    (finished: boolean) => {
      setRunning(false);
      setProgress((previous) => ({ ...previous, completed: previous.completed || finished || steps.every((step) => previous.seen.includes(step.id)) }));
    },
    [setProgress, steps],
  );

  // First visit of the dashboard: start by itself once the screen has settled.
  useEffect(() => {
    if (pathname !== "/admin" || progress !== null) return;
    const timer = setTimeout(() => start(), 900);
    return () => clearTimeout(timer);
  }, [pathname, progress, start]);

  useEffect(() => {
    const onStart = () => start();
    window.addEventListener(START_EVENT, onStart);
    return () => window.removeEventListener(START_EVENT, onStart);
  }, [start]);

  const step = running ? steps[index] : undefined;

  // Remember each step once shown.
  useEffect(() => {
    if (step) setProgress((previous) => (previous.seen.includes(step.id) ? previous : { ...previous, seen: [...previous.seen, step.id] }));
  }, [step, setProgress]);

  // Follow the highlighted element when the page scrolls or the window changes size.
  useEffect(() => {
    if (!step) return;
    visibleTarget(step.target)?.scrollIntoView({ block: "nearest" });
    const measure = () => setRect(visibleTarget(step.target)?.getBoundingClientRect() ?? null);
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [step]);

  // Place the card beside the highlighted element (right, else below, else above), inside the window.
  useLayoutEffect(() => {
    const box = card.current;
    if (!step || !box) return;
    const width = box.offsetWidth;
    const height = box.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (!rect) {
      setCardPos({ top: Math.max(GAP, (vh - height) / 2), left: Math.max(GAP, (vw - width) / 2) });
      return;
    }
    let top: number;
    let left: number;
    if (rect.right + PAD + GAP + width <= vw - GAP) {
      left = rect.right + PAD + GAP;
      top = rect.top + rect.height / 2 - height / 2;
    } else if (rect.bottom + PAD + GAP + height <= vh - GAP) {
      top = rect.bottom + PAD + GAP;
      left = rect.left;
    } else {
      top = rect.top - PAD - GAP - height;
      left = rect.left;
    }
    setCardPos({ top: Math.min(Math.max(GAP, top), vh - height - GAP), left: Math.min(Math.max(GAP, left), vw - width - GAP) });
  }, [step, rect]);

  // Keyboard: arrows move, Esc pauses; the card takes the focus so screen readers read it.
  useEffect(() => {
    if (!step) return;
    card.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") stop(false);
      else if (event.key === "ArrowRight") setIndex((value) => Math.min(value + 1, steps.length - 1));
      else if (event.key === "ArrowLeft") setIndex((value) => Math.max(value - 1, 0));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [step, steps.length, stop]);

  // The checklist closes with Esc or a click elsewhere.
  useEffect(() => {
    if (!panel) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setPanel(false);
    const onClick = (event: MouseEvent) => !launcher.current?.contains(event.target as Node) && setPanel(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [panel]);

  if (step) {
    const last = index === steps.length - 1;
    return (
      <div className="fixed inset-0 z-[60] print:hidden" aria-live="polite">
        {/* The dimmed screen, with a hole around the highlighted part. Clicking the dim area does nothing, so a stray
            click does not end the tour. */}
        {rect ? (
          <div
            className="pointer-events-none absolute rounded-xl transition-all duration-200"
            style={{
              top: rect.top - PAD,
              left: rect.left - PAD,
              width: rect.width + PAD * 2,
              height: rect.height + PAD * 2,
              // An outline, not a ring: Tailwind rings are box-shadows and this one is taken by the dimmed screen.
              outline: "2px solid rgb(var(--color-brand))",
              outlineOffset: 0,
              boxShadow: "0 0 0 6px rgb(var(--color-brand) / 0.25), 0 0 0 9999px rgb(0 0 0 / 0.72)",
            }}
          />
        ) : (
          <div className="absolute inset-0 bg-black/70" />
        )}
        <div className="absolute inset-0" />

        <div
          ref={card}
          role="dialog"
          aria-modal="true"
          aria-labelledby="tour-title"
          aria-describedby="tour-body"
          tabIndex={-1}
          className="absolute w-[min(22rem,calc(100vw-1.5rem))] rounded-2xl border bg-surface p-5 shadow-lift outline-none transition-[top,left] duration-200"
          style={cardPos ?? { top: -9999, left: -9999 }}
        >
          <div className="mb-2 flex items-start justify-between gap-3">
            <p className="eyebrow">{t("progress", { step: index + 1, total: steps.length })}</p>
            <button type="button" onClick={() => stop(false)} className="-mr-2 -mt-1 rounded-md p-1 text-text-faint hover:text-text" aria-label={t("close")}>
              <Icon name="close" className="h-4 w-4" />
            </button>
          </div>
          <h2 id="tour-title" className="font-display text-lg font-bold">
            {t(`steps.${step.id}.title`)}
          </h2>
          <p id="tour-body" className="mt-1.5 text-sm text-text-muted">
            {t(`steps.${step.id}.body`)}
          </p>
          {/* Wraps when the dots and buttons do not fit side by side (long labels, larger text): the buttons then sit on
              their own line, on the right, instead of spilling out of the card. */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-x-2 gap-y-3">
            <div className="flex shrink-0 gap-1" aria-hidden="true">
              {steps.map((item, position) => (
                <span
                  key={item.id}
                  className={`h-1.5 rounded-full transition-all ${
                    position === index ? "w-4 bg-brand" : position < index ? "w-1.5 bg-brand/40" : "w-1.5 bg-text-faint/30"
                  }`}
                />
              ))}
            </div>
            <div className="ml-auto flex shrink-0 gap-2">
              {index === 0 ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => stop(false)}>
                  {t("skip")}
                </button>
              ) : (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setIndex(index - 1)}>
                  {t("back")}
                </button>
              )}
              <button type="button" className="btn btn-primary btn-sm" onClick={last ? () => stop(true) : () => setIndex(index + 1)}>
                {last ? t("finish") : index === 0 ? t("start") : t("next")}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Not finished yet: the "Getting started" button stays at the bottom right, with the steps done and left.
  if (!progress || progress.completed || progress.hidden || steps.length === 0) return null;
  const done = steps.filter((item) => progress.seen.includes(item.id)).length;
  const next = steps.find((item) => !progress.seen.includes(item.id));
  const percent = Math.round((done / steps.length) * 100);

  return (
    <div ref={launcher} className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-3 print:hidden sm:bottom-6 sm:right-6">
      {panel && (
        <div id="tour-checklist" role="dialog" aria-labelledby="tour-checklist-title" className="w-[min(20rem,calc(100vw-2rem))] rounded-2xl border bg-surface shadow-lift">
          <div className="border-b px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <h2 id="tour-checklist-title" className="font-display font-bold">
                {t("launcher.title")}
              </h2>
              <button type="button" onClick={() => setPanel(false)} className="-mr-1 rounded-md p-1 text-text-faint hover:text-text" aria-label={t("launcher.close")}>
                <Icon name="close" className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-0.5 text-xs text-text-muted">{t("launcher.count", { done, total: steps.length })}</p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
              <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${percent}%` }} />
            </div>
          </div>
          <ul className="max-h-[45vh] overflow-y-auto p-2">
            {steps.map((item) => {
              const seen = progress.seen.includes(item.id);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => start(item.id)}
                    className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-surface-2"
                  >
                    <span
                      className={`flex h-5 w-5 flex-none items-center justify-center rounded-full border ${seen ? "border-brand bg-brand text-white" : "text-transparent"}`}
                      aria-hidden="true"
                    >
                      <Icon name="check" className="h-3 w-3" />
                    </span>
                    <span className={seen ? "text-text-muted line-through decoration-text-faint" : "font-semibold"}>{t(`steps.${item.id}.title`)}</span>
                    <span className="sr-only">{seen ? t("launcher.seen") : t("launcher.notSeen")}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center justify-between gap-2 border-t px-4 py-3">
            <button type="button" className="text-xs font-semibold text-text-muted hover:text-text" onClick={() => setProgress((previous) => ({ ...previous, hidden: true }))}>
              {t("launcher.hide")}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => start(next?.id)}>
              {done === 0 ? t("launcher.start") : t("launcher.continue")}
            </button>
          </div>
        </div>
      )}
      <button
        type="button"
        onClick={() => setPanel((value) => !value)}
        aria-expanded={panel}
        aria-controls={panel ? "tour-checklist" : undefined}
        className="flex items-center gap-2.5 rounded-full border bg-surface py-2 pl-2 pr-4 text-sm font-semibold shadow-lift hover:border-brand/50"
      >
        {/* Progress ring. */}
        <span className="relative flex h-8 w-8 items-center justify-center" aria-hidden="true">
          <svg viewBox="0 0 36 36" className="absolute inset-0 h-8 w-8 -rotate-90">
            <circle cx="18" cy="18" r="15" fill="none" strokeWidth="3.5" className="stroke-surface-2" />
            <circle cx="18" cy="18" r="15" fill="none" strokeWidth="3.5" strokeLinecap="round" className="stroke-brand transition-all" strokeDasharray={`${(percent / 100) * 94.25} 94.25`} />
          </svg>
          <Icon name="bulb" className="h-3.5 w-3.5 text-brand-text" />
        </span>
        <span>{t("launcher.title")}</span>
        <span className="text-xs font-normal tabular-nums text-text-muted">
          {done}/{steps.length}
        </span>
      </button>
    </div>
  );
}
