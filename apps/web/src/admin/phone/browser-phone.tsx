"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { Call as TwilioCall, Device } from "@twilio/voice-sdk";
import type { TransferTargets } from "@kouland/contracts";
import { Icon } from "@kouland/ui";
import { useCan } from "@/admin/session";
import { api } from "@/lib/api";

/**
 * The CRM as a phone (Twilio Voice SDK). Once turned on in a browser, that browser rings for the person's calls and
 * places their calls to customers. It stays on in that browser (remembered locally) until turned off, and only
 * works while a CRM tab is open.
 */

const STORAGE_KEY = "kouland.crm.browserPhone";

export type BrowserPhoneStatus = "unavailable" | "off" | "starting" | "ready" | "error";

interface ActiveCall {
  direction: "in" | "out";
  state: "ringing" | "connecting" | "open";
  name: string | null;
  number: string;
  customerId: string | null;
  since: number | null;
  muted: boolean;
  /** The CRM's call (incoming calls rung by the CRM): needed to transfer it. */
  callId: string | null;
  /** A transferred call: who transferred it. */
  transferredBy: string | null;
}

interface BrowserPhoneContext {
  status: BrowserPhoneStatus;
  error: string | null;
  /** A call is ringing or in progress. */
  busy: boolean;
  turnOn: () => Promise<void>;
  turnOff: () => void;
  /** Calls a customer, or a number typed on the keypad (`id` and `name` null), from this browser. */
  call: (customer: { id: string | null; name: string | null; phone: string }) => Promise<void>;
}

const Context = createContext<BrowserPhoneContext | null>(null);

export function useBrowserPhone(): BrowserPhoneContext {
  const value = useContext(Context);
  if (!value) throw new Error("useBrowserPhone outside BrowserPhoneProvider");
  return value;
}

type TwilioErrorLike = { code?: number; description?: string; message?: string } | undefined;

/** "Twilio was unable to validate your Access Token (20101)": Twilio's own words, with its code to look up. */
function describe(e: TwilioErrorLike): string | null {
  if (!e) return null;
  const text = e.description || e.message;
  if (!text) return null;
  return e.code ? `${text} (${e.code})` : text;
}

function remembered(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

function remember(on: boolean) {
  try {
    if (on) window.localStorage.setItem(STORAGE_KEY, "on");
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode: on for this visit only */
  }
}

export function BrowserPhoneProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("phone.browser");
  const tRef = useRef(t);
  tRef.current = t;
  const { can } = useCan();
  const allowed = can("PHONE", "VIEW");
  const [status, setStatus] = useState<BrowserPhoneStatus>("unavailable");
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<ActiveCall | null>(null);
  const device = useRef<Device | null>(null);
  const current = useRef<TwilioCall | null>(null);

  const stop = useCallback(() => {
    device.current?.destroy();
    device.current = null;
    current.current = null;
    setActive(null);
  }, []);

  const follow = useCallback((call: TwilioCall) => {
    current.current = call;
    const done = () => {
      if (current.current !== call) return;
      current.current = null;
      setActive(null);
    };
    call.on("accept", () => setActive((a) => (a ? { ...a, state: "open", since: Date.now() } : a)));
    call.on("mute", (muted: boolean) => setActive((a) => (a ? { ...a, muted } : a)));
    call.on("disconnect", done);
    call.on("cancel", done);
    call.on("reject", done);
    call.on("error", (e: TwilioErrorLike) => {
      setError(describe(e));
      done();
    });
  }, []);

  const start = useCallback(async () => {
    setStatus("starting");
    setError(null);
    try {
      const phone = await api.calls.browserPhone();
      if (!phone.enabled || !phone.token) {
        setStatus("unavailable");
        return;
      }
      // Loaded only in browsers that turn it on.
      const { Device } = await import("@twilio/voice-sdk");
      if (!Device.isSupported) {
        setStatus("error");
        setError(tRef.current("unsupported"));
        return;
      }
      stop();
      const next = new Device(phone.token, { closeProtection: true, logLevel: "error" });
      device.current = next;
      next.on("registered", () => setStatus("ready"));
      next.on("error", (e: TwilioErrorLike) => {
        setError(describe(e));
        setStatus((s) => (s === "starting" ? "error" : s));
      });
      next.on("tokenWillExpire", async () => {
        try {
          const fresh = await api.calls.browserPhone();
          if (fresh.token) next.updateToken(fresh.token);
        } catch {
          /* the SDK warns again before the token expires */
        }
      });
      next.on("incoming", (call: TwilioCall) => {
        const params = call.customParameters;
        setActive({
          direction: "in",
          state: "ringing",
          name: params.get("customerName") || null,
          number: params.get("from") || call.parameters.From || "",
          customerId: params.get("customerId") || null,
          since: null,
          muted: false,
          callId: params.get("callId") || null,
          transferredBy: params.get("transferredBy") || null,
        });
        follow(call);
      });
      await next.register();
    } catch (e) {
      setStatus("error");
      // The "error" event usually said why already.
      setError((previous) => previous ?? describe(e as TwilioErrorLike));
    }
  }, [follow, stop]);

  // Comes back on by itself in a browser where it was turned on.
  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    api.calls
      .browserPhone()
      .then((phone) => {
        if (cancelled) return;
        if (!phone.enabled) setStatus("unavailable");
        else if (remembered()) void start();
        else setStatus("off");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      stop();
    };
  }, [allowed, start, stop]);

  const turnOn = useCallback(async () => {
    // Asked now, while the person clicks, rather than when a call rings.
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
    } catch {
      setStatus("error");
      setError(tRef.current("micDenied"));
      return;
    }
    remember(true);
    await start();
  }, [start]);

  const turnOff = useCallback(() => {
    remember(false);
    stop();
    setStatus("off");
    setError(null);
  }, [stop]);

  const call = useCallback(
    async (customer: { id: string | null; name: string | null; phone: string }) => {
      if (!device.current || current.current) return;
      const row = await api.calls.startBrowser({ customerId: customer.id, to: customer.phone });
      // A typed number may turn out to be a customer's: the CRM links it.
      setActive({ direction: "out", state: "connecting", name: row.customer?.name ?? customer.name, number: row.toNumber, customerId: row.customer?.id ?? customer.id, since: null, muted: false, callId: row.id, transferredBy: null });
      try {
        follow(await device.current.connect({ params: { callId: row.id } }));
      } catch (e) {
        setActive(null);
        throw e;
      }
    },
    [follow],
  );

  return (
    <Context.Provider value={{ status, error, busy: active !== null, turnOn, turnOff, call }}>
      {children}
      {active && <CallPanel call={active} actions={current} />}
    </Context.Provider>
  );
}

/** The call in progress, above everything else on the screen (also above open dialogs). */
function CallPanel({ call, actions }: { call: ActiveCall; actions: { current: TwilioCall | null } }) {
  const t = useTranslations("phone.browser");
  const box = useRef<HTMLDivElement>(null);
  const [, tick] = useState(0);

  useEffect(() => {
    try {
      (box.current as (HTMLDivElement & { showPopover?: () => void }) | null)?.showPopover?.();
    } catch {
      /* already shown */
    }
  }, []);

  useEffect(() => {
    if (call.state !== "open") return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [call.state]);

  const [transferring, setTransferring] = useState(false);
  const seconds = call.since ? Math.floor((Date.now() - call.since) / 1000) : 0;
  const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const ringing = call.direction === "in" && call.state === "ringing";
  const label = ringing ? t("incoming") : call.state === "open" ? t("onCall", { time: elapsed }) : t("calling");

  return (
    <div
      ref={box}
      // A manual popover sits in the top layer, so it stays visible and clickable over an open dialog.
      {...{ popover: "manual" }}
      role="dialog"
      aria-live="assertive"
      aria-label={label}
      className="w-[min(22rem,calc(100vw-2rem))] rounded-2xl border bg-bg-alt p-4 text-text shadow-lift"
      style={{ position: "fixed", inset: "auto 1rem 1rem auto", margin: 0 }}
    >
      <div className="flex items-start gap-3">
        <span className={`flex h-10 w-10 flex-none items-center justify-center rounded-full ${ringing ? "animate-pulse bg-success text-white" : "bg-surface-2"}`}>
          <Icon name="phone" className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-text-muted">{label}</p>
          <p className="truncate font-display text-lg font-bold">{call.name ?? t("unknownCaller")}</p>
          <p className="truncate text-sm text-text-muted">{call.number}</p>
          {call.transferredBy && <p className="truncate text-xs font-semibold text-text-muted">{t("transferredBy", { name: call.transferredBy })}</p>}
          {call.customerId && (
            <Link href={`/admin/customers/${call.customerId}`} className="text-xs font-semibold text-brand-text hover:underline">
              {t("openCustomer")}
            </Link>
          )}
        </div>
      </div>
      {transferring && call.callId && <TransferPicker callId={call.callId} onClose={() => setTransferring(false)} />}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {ringing ? (
          <>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => actions.current?.reject()}>
              {t("decline")}
            </button>
            <button type="button" className="btn btn-sm bg-success text-white hover:opacity-90" onClick={() => actions.current?.accept()}>
              <Icon name="phone" className="h-4 w-4" />
              {t("answer")}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => actions.current?.mute(!call.muted)} aria-pressed={call.muted} disabled={call.state !== "open"}>
              {call.muted ? t("unmute") : t("mute")}
            </button>
            {call.direction === "in" && call.callId && call.state === "open" && !transferring && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setTransferring(true)}>
                {t("transfer")}
              </button>
            )}
            <button type="button" className="btn btn-primary btn-sm" onClick={() => actions.current?.disconnect()}>
              {t("hangUp")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Where to transfer the call: a department or a person. Once chosen, the caller waits on hold with music and this
 * call ends here (the CRM says who takes it, or brings it back if nobody does).
 */
function TransferPicker({ callId, onClose }: { callId: string; onClose: () => void }) {
  const t = useTranslations("phone.browser");
  const [targets, setTargets] = useState<TransferTargets | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    api.calls
      .transferTargets()
      .then(setTargets)
      .catch((e: Error) => setError(e.message));
  }, []);

  async function send(target: { departmentId: string } | { userId: string }) {
    setSending(true);
    setError(null);
    try {
      await api.calls.transfer(callId, target);
      // The caller is now on hold: Twilio ends this browser's side of the call, which closes the panel.
    } catch (e) {
      setError((e as Error).message || t("transferFailed"));
      setSending(false);
    }
  }

  const empty = targets && targets.departments.length === 0 && targets.people.length === 0;
  return (
    <div className="mt-3 rounded-xl border bg-surface p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">{t("transferTitle")}</p>
        <button type="button" className="text-xs font-semibold text-text-muted hover:underline" onClick={onClose} disabled={sending}>
          {t("transferCancel")}
        </button>
      </div>
      <p className="mb-2 text-xs text-text-muted">{t("transferHint")}</p>
      {error && <p className="mb-2 text-xs font-semibold text-error">{error}</p>}
      {!targets && !error && <p className="text-xs text-text-muted">…</p>}
      {empty && <p className="text-xs text-text-muted">{t("transferNobody")}</p>}
      <div className="flex max-h-56 flex-col gap-3 overflow-y-auto">
        {targets && targets.departments.length > 0 && (
          <div>
            <p className="eyebrow mb-1">{t("transferDepartments")}</p>
            <div className="flex flex-wrap gap-1.5">
              {targets.departments.map((d) => (
                <button key={d.id} type="button" className="btn btn-outline btn-sm" disabled={sending} onClick={() => void send({ departmentId: d.id })}>
                  {d.name}
                </button>
              ))}
            </div>
          </div>
        )}
        {targets && targets.people.length > 0 && (
          <div>
            <p className="eyebrow mb-1">{t("transferPeople")}</p>
            <div className="flex flex-wrap gap-1.5">
              {targets.people.map((p) => (
                <button key={p.id} type="button" className="btn btn-outline btn-sm" disabled={sending} onClick={() => void send({ userId: p.id })}>
                  {p.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      {sending && <p className="mt-2 text-xs font-semibold text-text-muted">{t("transferring")}</p>}
    </div>
  );
}

/** Turns calls in this browser on or off, at the bottom of the menu. Hidden when calls in the browser are not set up. */
export function BrowserPhoneSwitch() {
  const t = useTranslations("phone.browser");
  const { status, error, turnOn, turnOff } = useBrowserPhone();
  if (status === "unavailable") return null;
  const ready = status === "ready";
  return (
    <div className="flex flex-col gap-2 rounded-lg border px-3 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <Icon name="phone" className="h-4 w-4" />
          {t("title")}
        </span>
        <span className={`flex items-center gap-1.5 text-xs font-semibold ${ready ? "text-success" : status === "error" ? "text-error" : "text-text-muted"}`}>
          <span className={`h-2 w-2 rounded-full ${ready ? "bg-success" : status === "error" ? "bg-error" : "bg-text-muted"}`} aria-hidden="true" />
          {ready ? t("on") : status === "starting" ? t("starting") : t("off")}
        </span>
      </div>
      <p className="text-xs text-text-muted" aria-live="polite">
        {ready ? t("ready") : status === "error" ? (error ?? t("failed")) : t("offHint")}
      </p>
      {ready ? (
        <button type="button" className="btn btn-outline btn-sm w-full" onClick={turnOff}>
          {t("turnOff")}
        </button>
      ) : (
        <button type="button" className="btn btn-primary btn-sm w-full" onClick={() => void turnOn()} disabled={status === "starting"}>
          <Icon name="phone" className="h-4 w-4" />
          {status === "starting" ? t("starting") : status === "error" ? t("retry") : t("turnOn")}
        </button>
      )}
    </div>
  );
}
