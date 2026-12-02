"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { Call as TwilioCall, Device } from "@twilio/voice-sdk";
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
  const allowed = can("CUSTOMERS", "VIEW");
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
      setActive({ direction: "out", state: "connecting", name: row.customer?.name ?? customer.name, number: row.toNumber, customerId: row.customer?.id ?? customer.id, since: null, muted: false });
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
          {call.customerId && (
            <Link href={`/admin/customers/${call.customerId}`} className="text-xs font-semibold text-brand-text hover:underline">
              {t("openCustomer")}
            </Link>
          )}
        </div>
      </div>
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
            <button type="button" className="btn btn-primary btn-sm" onClick={() => actions.current?.disconnect()}>
              {t("hangUp")}
            </button>
          </>
        )}
      </div>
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
