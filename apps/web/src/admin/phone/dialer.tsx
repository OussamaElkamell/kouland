"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { AsYouType, getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js/max";
import { Field, Icon, Textarea } from "@kouland/ui";
import { useSubmit } from "@/admin/hooks";
import { useSession } from "@/admin/session";
import { FormError, Modal } from "@/admin/ui";
import { api } from "@/lib/api";
import { useBrowserPhone } from "./browser-phone";

export type DialMode = "call" | "sms";

interface Recent {
  phone: string;
  name: string | null;
  customerId: string | null;
}

interface Suggestion extends Recent {
  key: string;
  recent?: boolean;
}

const COUNTRY_KEY = "kouland-crm:dial-countries";
const RECENT_KEY = "kouland-crm:dial-recent";
const KEYS: Array<[string, string]> = [
  ["1", ""],
  ["2", "ABC"],
  ["3", "DEF"],
  ["4", "GHI"],
  ["5", "JKL"],
  ["6", "MNO"],
  ["7", "PQRS"],
  ["8", "TUV"],
  ["9", "WXYZ"],
  ["*", ""],
  ["0", "+"],
  ["#", ""],
];

function readList<T>(key: string): T[] {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    return Array.isArray(value) ? (value as T[]) : [];
  } catch {
    return [];
  }
}

function writeList<T>(key: string, list: T[]) {
  try {
    window.localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* private mode */
  }
}

/** The country to start with: the last one used in this browser, else the browser's region, else the United States. */
function defaultCountry(): CountryCode {
  const saved = readList<CountryCode>(COUNTRY_KEY)[0];
  if (saved && getCountries().includes(saved)) return saved;
  for (const language of navigator.languages ?? []) {
    const region = language.split("-")[1]?.toUpperCase() as CountryCode | undefined;
    if (region && getCountries().includes(region)) return region;
  }
  return "US";
}

/**
 * A phone keypad to call or text any number: the country code chosen from a list (recently used countries first,
 * the last one remembered), the number typed or tapped and formatted for that country, and checked before it is
 * dialled. While typing, customers with a matching number or name are suggested, and recent numbers are offered.
 */
export function Dialer({ open, mode: initialMode, onClose, onDone }: { open: boolean; mode: DialMode; onClose: () => void; onDone: () => void }) {
  const t = useTranslations("phone");
  const tc = useTranslations("common");
  const locale = useLocale();
  const { user } = useSession();
  const browser = useBrowserPhone();
  const inBrowser = browser.status === "ready";
  const action = useSubmit();
  const input = useRef<HTMLInputElement>(null);
  const top = useRef<HTMLDivElement>(null);

  const [mode, setMode] = useState<DialMode>(initialMode);
  const [country, setCountry] = useState<CountryCode>("US");
  const [recentCountries, setRecentCountries] = useState<CountryCode[]>([]);
  const [raw, setRaw] = useState("");
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(null);
  const [body, setBody] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [started, setStarted] = useState(false);

  // The server's reason for refusing a call or text (no workspace number, no extension...): the number has no field of
  // its own here, so it is shown at the top instead of "check the highlighted fields".
  const reason = action.errorFor("to") ?? action.errorFor("phone");

  // An error from the server is shown at the top: bring it into view.
  useEffect(() => {
    if (action.formError) top.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [action.formError]);

  // Each time it opens: the remembered country, an empty number.
  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setCountry(defaultCountry());
    setRecentCountries(readList<CountryCode>(COUNTRY_KEY).filter((code) => getCountries().includes(code)));
    setRaw("");
    setCustomer(null);
    setBody("");
    setStarted(false);
    action.setFormError(null);
    setTimeout(() => input.current?.focus(), 50);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMode]);

  const regionNames = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: "region" });
    } catch {
      return null;
    }
  }, [locale]);
  const countryName = (code: CountryCode) => regionNames?.of(code) ?? code;
  const allCountries = useMemo(
    () => getCountries().map((code) => ({ code, name: regionNames?.of(code) ?? code, dial: getCountryCallingCode(code) })).sort((a, b) => a.name.localeCompare(b.name, locale)),
    [regionNames, locale],
  );

  // Letters mean a search by name; otherwise it is a number, formatted for the chosen country as it is typed.
  const searching = /[a-z]/i.test(raw);
  const international = raw.trim().startsWith("+");
  const parsed = searching ? undefined : parsePhoneNumberFromString(raw, international ? undefined : country);
  const valid = Boolean(parsed?.isValid());
  const e164 = valid ? parsed!.number : null;
  const typer = new AsYouType(international ? undefined : country);
  const shown = searching ? raw : typer.input(raw);
  // With "+", the country comes from the number itself, as soon as its digits tell (before the number is complete).
  const detected = international ? (parsed?.country ?? typer.getCountry()) : country;
  const callingCode = international ? typer.getCallingCode() : undefined;

  useEffect(() => {
    if (detected && detected !== country && international) setCountry(detected);
  }, [detected, international, country]);

  function onType(value: string) {
    setCustomer(null);
    if (/[a-z]/i.test(value)) return setRaw(value);
    const cleaned = value.replace(/[^\d+*#]/g, "").replace(/(?!^)\+/g, "");
    // Deleting only a space or bracket of the formatting deletes the digit before it.
    const previous = raw.replace(/[^\d+*#]/g, "");
    setRaw(cleaned === previous && value.length < shown.length ? cleaned.slice(0, -1) : cleaned);
  }

  function press(key: string) {
    setCustomer(null);
    setRaw((value) => (searching ? "" : value) + (key === "+" ? (value ? "" : "+") : key));
    input.current?.focus();
  }

  // Suggestions: customers whose number or name matches what is typed, else the recent numbers.
  useEffect(() => {
    if (!open) return;
    const term = searching ? raw.trim() : raw.replace(/\D/g, "");
    if (customer || term.length < (searching ? 2 : 3)) {
      setSuggestions(
        customer
          ? []
          : readList<Recent>(RECENT_KEY)
              .slice(0, 5)
              .map((item) => ({ ...item, key: `r-${item.phone}`, recent: true })),
      );
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const page = await api.customers.list({ q: term, page: 1, pageSize: 5 }).catch(() => null);
      if (cancelled || !page) return;
      setSuggestions(
        page.items.filter((item) => item.phone).map((item) => ({ key: `c-${item.id}`, phone: item.phone!, name: item.displayName, customerId: item.id })),
      );
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [raw, searching, customer, open]);

  function choose(item: Suggestion) {
    const number = parsePhoneNumberFromString(item.phone, country);
    if (number?.country) setCountry(number.country);
    setRaw(number?.number ?? item.phone);
    setCustomer(item.customerId && item.name ? { id: item.customerId, name: item.name } : null);
    input.current?.focus();
  }

  /** Remembers the country (first in the list next time) and the number (in the recent numbers). */
  function remember(phone: string, name: string | null, customerId: string | null) {
    const used = parsePhoneNumberFromString(phone)?.country ?? country;
    writeList(COUNTRY_KEY, [used, ...readList<CountryCode>(COUNTRY_KEY).filter((code) => code !== used)].slice(0, 5));
    writeList(RECENT_KEY, [{ phone, name, customerId }, ...readList<Recent>(RECENT_KEY).filter((item) => item.phone !== phone)].slice(0, 8));
  }

  async function call() {
    if (!e164) return;
    if (inBrowser) {
      const done = await action.submit(async () => {
        await browser.call({ id: customer?.id ?? null, name: customer?.name ?? null, phone: e164 });
        return true;
      });
      if (done) {
        remember(e164, customer?.name ?? null, customer?.id ?? null);
        onClose();
        onDone();
      }
      return;
    }
    const row = await action.submit(() => api.calls.start({ customerId: customer?.id ?? null, to: e164 }));
    if (row) {
      remember(e164, row.customer?.name ?? customer?.name ?? null, row.customer?.id ?? customer?.id ?? null);
      setStarted(true);
      onDone();
    }
  }

  async function sendSms(event: FormEvent) {
    event.preventDefault();
    if (!e164 || !body.trim()) return;
    const row = await action.submit(() => api.sms.send({ customerId: customer?.id ?? null, to: e164, body }));
    if (row) {
      remember(e164, row.customer?.name ?? customer?.name ?? null, row.customer?.id ?? customer?.id ?? null);
      onClose();
      onDone();
    }
  }

  const canCall = inBrowser || Boolean(user.phone);
  const status = searching
    ? t("dialer.searchHint")
    : !raw
      ? t("dialer.typeHint")
      : valid
        ? t("dialer.valid", { number: parsed!.formatInternational(), country: countryName(parsed!.country ?? country) })
        : detected
          ? t("dialer.invalid", { country: countryName(detected) })
          : t("dialer.incomplete");

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === "call" ? t("dialer.callTitle") : t("dialer.smsTitle")}
      footer={
        started ? (
          <button type="button" className="btn btn-primary" onClick={onClose}>
            {tc("close")}
          </button>
        ) : (
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {tc("cancel")}
            </button>
            {mode === "call" ? (
              <button type="button" className="btn btn-primary" onClick={() => void call()} disabled={!valid || !canCall || action.pending || browser.busy}>
                <Icon name="phone" className="h-4 w-4" />
                {action.pending ? tc("working") : t("callNow")}
              </button>
            ) : (
              <button type="submit" form="dialer-sms" className="btn btn-primary" disabled={!valid || !body.trim() || action.pending}>
                <Icon name="message" className="h-4 w-4" />
                {action.pending ? tc("working") : t("send")}
              </button>
            )}
          </>
        )
      }
    >
      {started ? (
        <p className="text-sm">{t("ringing", { phone: user.phone ?? "" })}</p>
      ) : (
        <div ref={top} className="flex flex-col gap-4">
          <FormError message={reason ?? action.formError} />

          <div className="flex gap-1 self-start rounded-full border p-1" role="tablist" aria-label={t("dialer.mode")}>
            {(["call", "sms"] as const).map((id) => (
              <button key={id} type="button" role="tab" aria-selected={mode === id} onClick={() => setMode(id)} className={`btn btn-sm ${mode === id ? "btn-primary" : "btn-ghost"}`}>
                <Icon name={id === "call" ? "phone" : "message"} className="h-4 w-4" />
                {id === "call" ? t("call") : t("text")}
              </button>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_14rem]">
            <div className="flex min-w-0 flex-col gap-3">
              <div>
                <label htmlFor="dialer-country" className="mb-1.5 block text-sm font-semibold">
                  {t("dialer.country")}
                </label>
                <select
                  id="dialer-country"
                  className="select"
                  value={international && !detected ? "" : country}
                  onChange={(event) => {
                    const next = event.target.value as CountryCode;
                    setCountry(next);
                    // Choosing a country turns a "+..." number back into a national one for that country.
                    if (international) setRaw(parsePhoneNumberFromString(raw)?.nationalNumber ?? raw.replace(/^\+\d{0,3}/, ""));
                  }}
                >
                  {international && !detected && <option value="">{callingCode ? t("dialer.fromNumber", { code: callingCode }) : t("dialer.fromNumberAny")}</option>}
                  {recentCountries.length > 0 && (
                    <optgroup label={t("dialer.recentCountries")}>
                      {recentCountries.map((code) => (
                        <option key={`r-${code}`} value={code}>
                          {countryName(code)} (+{getCountryCallingCode(code)})
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label={t("dialer.allCountries")}>
                    {allCountries.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.name} (+{item.dial})
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>

              <div>
                <label htmlFor="dialer-number" className="mb-1.5 block text-sm font-semibold">
                  {t("dialer.number")}
                </label>
                <div className={`flex items-center rounded-xl border bg-surface ${valid ? "border-success/70" : raw && !searching ? "border-error/60" : "focus-within:border-brand"}`}>
                  {!international && !searching && <span className="pl-3 font-mono text-lg text-text-muted">+{getCountryCallingCode(country)}</span>}
                  <input
                    ref={input}
                    id="dialer-number"
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    value={shown}
                    onChange={(event) => onType(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && mode === "call" && valid) void call();
                    }}
                    placeholder={t("dialer.placeholder")}
                    aria-describedby="dialer-status"
                    className="w-full min-w-0 bg-transparent px-3 py-2.5 font-mono text-lg tracking-wide outline-none placeholder:font-sans placeholder:text-sm placeholder:tracking-normal placeholder:text-text-faint"
                  />
                </div>
                <p id="dialer-status" aria-live="polite" className={`mt-1.5 flex items-center gap-1.5 text-xs ${valid ? "text-success" : raw && !searching ? "text-error" : "text-text-muted"}`}>
                  {valid && <Icon name="check" className="h-3.5 w-3.5" />}
                  {status}
                </p>
              </div>

              {customer ? (
                <p className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm">
                  <Icon name="users" className="h-4 w-4 text-text-muted" />
                  <span className="min-w-0 flex-1 truncate">
                    {t("dialer.linked")}{" "}
                    <Link href={`/admin/customers/${customer.id}`} className="font-semibold text-brand-text hover:underline">
                      {customer.name}
                    </Link>
                  </span>
                </p>
              ) : (
                suggestions.length > 0 && (
                  <div>
                    <p className="eyebrow mb-1">{suggestions[0]?.recent ? t("dialer.recentNumbers") : t("dialer.suggestions")}</p>
                    <ul className="flex flex-col">
                      {suggestions.map((item) => (
                        <li key={item.key}>
                          <button type="button" onClick={() => choose(item)} className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-surface-2">
                            <Icon name={item.recent ? "clock" : "users"} className="h-4 w-4 flex-none text-text-faint" />
                            <span className="min-w-0 flex-1 truncate font-semibold">{item.name ?? parsePhoneNumberFromString(item.phone)?.formatInternational() ?? item.phone}</span>
                            <span className="flex-none font-mono text-xs text-text-muted">{parsePhoneNumberFromString(item.phone)?.formatInternational() ?? item.phone}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )
              )}

              {mode === "call" && !canCall && (
                <p className="text-sm">
                  {t("noPhone")}{" "}
                  <Link href="/admin/account" className="font-semibold text-brand-text hover:underline">
                    {t("addPhone")}
                  </Link>
                </p>
              )}
              {mode === "call" && canCall && <p className="text-xs text-text-muted">{inBrowser ? t("dialer.viaBrowser") : t("dialer.viaPhone", { me: user.phone ?? "" })}</p>}

              {mode === "sms" && (
                <form id="dialer-sms" onSubmit={sendSms} noValidate>
                  <Field htmlFor="dialer-body" label={t("message")} hint={t("smsLength", { count: body.length })} error={action.errorFor("body")}>
                    <Textarea id="dialer-body" rows={4} maxLength={1600} value={body} onChange={(e) => setBody(e.target.value)} invalid={!!action.errorFor("body")} />
                  </Field>
                </form>
              )}
            </div>

            {/* The keypad, like on a phone. 0 also gives "+" for an international number. */}
            <div className="grid grid-cols-3 gap-2 self-start" aria-label={t("dialer.keypad")} role="group">
              {KEYS.map(([key, letters]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => press(key)}
                  onContextMenu={(event) => {
                    if (key === "0") {
                      event.preventDefault();
                      press("+");
                    }
                  }}
                  aria-label={key}
                  className="flex h-14 flex-col items-center justify-center rounded-2xl border bg-surface-2/60 leading-none transition hover:border-brand/40 hover:bg-surface-2 active:scale-95"
                >
                  <span className="font-display text-xl font-bold">{key}</span>
                  <span className="mt-0.5 h-3 text-[0.6rem] font-semibold tracking-widest text-text-faint">{letters}</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => press("+")}
                disabled={Boolean(raw)}
                className="flex h-10 items-center justify-center rounded-xl text-sm font-semibold text-text-muted hover:text-text disabled:opacity-40"
                aria-label={t("dialer.plus")}
              >
                +
              </button>
              <span />
              <button
                type="button"
                onClick={() => {
                  setCustomer(null);
                  setRaw((value) => value.slice(0, -1));
                  input.current?.focus();
                }}
                disabled={!raw}
                className="flex h-10 items-center justify-center rounded-xl text-text-muted hover:text-text disabled:opacity-40"
                aria-label={t("dialer.delete")}
              >
                <Icon name="arrow" className="h-5 w-5 rotate-180" />
              </button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
