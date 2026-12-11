"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { ApiError } from "@kouland/api-client";
import { DATE_LOCALE, INTL_LOCALE, toCrmLocale } from "./locale";

/** Loads data for a screen and reloads it when `deps` change. Errors are kept to show, not thrown. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);

  const run = useCallback(async () => {
    const call = ++latest.current;
    setLoading(true);
    try {
      const result = await load();
      if (call === latest.current) {
        setData(result);
        setError(null);
      }
    } catch (caught) {
      if (call === latest.current) setError(caught instanceof ApiError ? caught : new ApiError(500, String(caught)));
    } finally {
      if (call === latest.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    void run();
  }, [run]);

  return { data, error, loading, reload: run, setData };
}

/**
 * Form state for an API call: runs it, and turns the API's field error codes into sentences in the CRM language.
 * `errorFor("customer.email")` gives the message for one field.
 */
export function useSubmit() {
  const t = useTranslations("errors");
  const [pending, setPending] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const submit = useCallback(
    async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
      setPending(true);
      setFieldErrors({});
      setFormError(null);
      try {
        return await action();
      } catch (error) {
        if (error instanceof ApiError) {
          setFieldErrors(error.fieldErrors);
          setFormError(
            error.status === 0
              ? t("network")
              : error.status === 403
                ? t("forbidden")
                : error.status === 429
                  ? t("tooMany")
                  : Object.keys(error.fieldErrors).length > 0
                    ? t("checkFields")
                    : // 503: a service is not set up on the server; the API says which, in words meant for people.
                      error.status >= 500 && error.status !== 503
                      ? t("generic")
                      : error.message,
          );
        } else {
          setFormError(t("generic"));
        }
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [t],
  );

  const errorFor = useCallback(
    (field: string): string | undefined => {
      const code = fieldErrors[field]?.[0];
      if (!code) return undefined;
      return t.has(`field.${code}`) ? t(`field.${code}`) : t("field.invalid");
    },
    [fieldErrors, t],
  );

  return { submit, pending, formError, errorFor, setFormError };
}

/** Dates and money in the CRM language. */
export function useFormat() {
  const crmLocale = toCrmLocale(useLocale());
  const locale = INTL_LOCALE[crmLocale];
  const dateLocale = DATE_LOCALE[crmLocale];
  return {
    date: (value: string | null | undefined) =>
      value ? new Intl.DateTimeFormat(dateLocale, { dateStyle: "medium", timeZone: value.length === 10 ? "UTC" : undefined }).format(new Date(value)) : "—",
    dateTime: (value: string | null | undefined) =>
      value ? new Intl.DateTimeFormat(dateLocale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "—",
    /** The time (and date) in a given time zone rather than the browser's. */
    timeIn: (value: string, timeZone: string) => new Intl.DateTimeFormat(dateLocale, { timeStyle: "short", timeZone }).format(new Date(value)),
    dateTimeIn: (value: string, timeZone: string) => new Intl.DateTimeFormat(dateLocale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(value)),
    time: (value: string) => new Intl.DateTimeFormat(dateLocale, { timeStyle: "short" }).format(new Date(value)),
    month: (value: string) => new Intl.DateTimeFormat(dateLocale, { month: "short" }).format(new Date(value)),
    number: (value: number) => new Intl.NumberFormat(locale).format(value),
    /** Short money for charts: $1.2K, $3.4M. */
    compactMoney: (value: number, currency = "USD") => new Intl.NumberFormat(locale, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(value),
    money: (value: number | null | undefined, currency = "USD") =>
      value === null || value === undefined
        ? "—"
        : new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: value % 1 === 0 ? 0 : 2 }).format(value),
  };
}

/** Where a list screen last was (its address with filters), so a detail screen's back link can return to it. */
export const LIST_RETURN_KEY = "kouland-crm:list:";

/**
 * List filters, search and page kept in the address bar: going back to a list, reloading it or sharing its link
 * shows the same results. Values equal to their default are left out of the address. `enabled: false` keeps the
 * state in memory only (lists embedded in another screen).
 */
export function useUrlState<T extends Record<string, string>>(defaults: T, enabled = true) {
  const defaultsRef = useRef(defaults);
  // From the router, not window.location: during a client navigation the address bar changes after the first render.
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const [state, setState] = useState<T>(() => {
    if (!enabled) return defaults;
    const params = new URLSearchParams(searchParams.toString());
    const restored: Record<string, string> = { ...defaults };
    for (const key of Object.keys(defaults)) {
      const value = params.get(key);
      if (value !== null) restored[key] = value;
    }
    return restored as T;
  });

  useEffect(() => {
    // Only the list's own address is changed (never the previous screen's while navigating).
    if (!enabled || window.location.pathname !== pathname) return;
    const params = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(state)) {
      if (value === defaultsRef.current[key]) params.delete(key);
      else params.set(key, value);
    }
    const query = params.toString();
    const url = `${window.location.pathname}${query ? `?${query}` : ""}`;
    if (url !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, "", url);
    try {
      window.sessionStorage.setItem(LIST_RETURN_KEY + window.location.pathname, url);
    } catch {
      /* private mode */
    }
  }, [state, enabled, pathname]);

  const update = useCallback((patch: Partial<T>) => setState((previous) => ({ ...previous, ...patch })), []);
  return [state, update] as const;
}
