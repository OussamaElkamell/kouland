"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Icon, type IconName } from "@kouland/ui";
import { api } from "@/lib/api";
import { useCan } from "./session";

export interface QuickSearchPage {
  href: string;
  label: string;
  icon: IconName;
}

interface Item {
  key: string;
  href: string;
  label: string;
  detail?: string;
  icon: IconName;
  group: "create" | "pages" | "customers" | "opportunities" | "tickets";
}

const OPEN_EVENT = "kouland-crm:quick-search";
const GROUPS: Item["group"][] = ["customers", "opportunities", "tickets", "pages", "create"];

/** Opens the quick search from anywhere (a button in the sidebar or the phone top bar). */
export function openQuickSearch() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/** Shows the keyboard shortcut next to a search button: ⌘K on Apple devices, Ctrl K elsewhere. */
export function QuickSearchShortcut() {
  const [apple, setApple] = useState(false);
  useEffect(() => setApple(/Mac|iPhone|iPad/.test(navigator.platform)), []);
  return <kbd className="rounded border bg-surface px-1.5 py-0.5 font-sans text-[0.65rem] font-semibold text-text-faint">{apple ? "⌘K" : "Ctrl K"}</kbd>;
}

/**
 * Quick search, opened with Ctrl/⌘+K, "/" or a search button: finds customers, opportunities and tickets by name,
 * number, email or phone, goes to any screen of the menu, and starts a new record. Arrow keys move, Enter opens.
 */
export function QuickSearch({ pages }: { pages: QuickSearchPage[] }) {
  const t = useTranslations("quickSearch");
  const router = useRouter();
  const { can } = useCan();
  // Plain flags: `can` is a new function on every render and must not restart the search effect.
  const see = { customers: can("CUSTOMERS", "VIEW"), sales: can("SALES", "VIEW"), tickets: can("TICKETS", "VIEW") };
  const add = { customers: can("CUSTOMERS", "EDIT"), sales: can("SALES", "EDIT"), tickets: can("TICKETS", "EDIT") };
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Item[]>([]);
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(0);

  // Ctrl/⌘+K anywhere; "/" when not typing in a field.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing = target?.closest("input, textarea, select, [contenteditable='true']");
      if ((event.key === "k" || event.key === "K") && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        setOpen((value) => !value);
      } else if (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        setOpen(true);
      }
    }
    const onOpen = () => setOpen(true);
    document.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      element.showModal();
      input.current?.focus();
    }
    if (!open && element.open) element.close();
    if (!open) {
      setQuery("");
      setResults([]);
      setActive(0);
    }
  }, [open]);

  // Search records after the user stops typing for a moment; only what this account may see.
  const term = query.trim();
  useEffect(() => {
    if (term.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      const page = { q: term, page: 1, pageSize: 5 };
      const [customers, opportunities, tickets] = await Promise.all([
        see.customers ? api.customers.list(page).catch(() => null) : null,
        see.sales ? api.opportunities.list(page).catch(() => null) : null,
        see.tickets ? api.tickets.list(page).catch(() => null) : null,
      ]);
      if (cancelled) return;
      setResults([
        ...(customers?.items ?? []).map((c): Item => ({
          key: `c-${c.id}`,
          href: `/admin/customers/${c.id}`,
          label: c.displayName,
          detail: [c.email, c.phone].filter(Boolean).join(" · "),
          icon: "users",
          group: "customers",
        })),
        ...(opportunities?.items ?? []).map((o): Item => ({
          key: `o-${o.id}`,
          href: `/admin/sales/${o.id}`,
          label: o.title,
          detail: o.customer.name,
          icon: "chart",
          group: "opportunities",
        })),
        ...(tickets?.items ?? []).map((ticket): Item => ({
          key: `t-${ticket.id}`,
          href: `/admin/tickets/${ticket.id}`,
          label: `#${ticket.number} ${ticket.subject}`,
          detail: ticket.customer?.name ?? ticket.requesterName ?? undefined,
          icon: "ticket",
          group: "tickets",
        })),
      ]);
      setSearching(false);
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [term, see.customers, see.sales, see.tickets]);

  const items = useMemo(() => {
    const lower = term.toLowerCase();
    const create: Item[] = [
      ...(add.customers ? [{ key: "new-customer", href: "/admin/customers/new", label: t("newCustomer"), icon: "plus" as const, group: "create" as const }] : []),
      ...(add.sales ? [{ key: "new-opportunity", href: "/admin/sales/new", label: t("newOpportunity"), icon: "plus" as const, group: "create" as const }] : []),
      ...(add.tickets ? [{ key: "new-ticket", href: "/admin/tickets/new", label: t("newTicket"), icon: "plus" as const, group: "create" as const }] : []),
    ];
    const screens: Item[] = pages.map((page) => ({ key: `p-${page.href}`, href: page.href, label: page.label, icon: page.icon, group: "pages" }));
    const matches = (item: Item) => !lower || item.label.toLowerCase().includes(lower);
    // Same order as the groups on screen, so the arrow keys move from top to bottom.
    const all = [...results, ...screens.filter(matches), ...create.filter(matches)];
    return GROUPS.flatMap((group) => all.filter((item) => item.group === group));
  }, [term, results, pages, add.customers, add.sales, add.tickets, t]);

  useEffect(() => setActive(0), [term, results]);

  function go(item: Item | undefined) {
    if (!item) return;
    setOpen(false);
    router.push(item.href);
  }

  function onInputKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => (items.length ? (index + 1) % items.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => (items.length ? (index - 1 + items.length) % items.length : 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      go(items[active]);
    }
  }

  // Keep the highlighted result in view while moving with the arrow keys.
  useEffect(() => {
    document.getElementById(`quick-search-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active]);


  return (
    <dialog
      ref={dialog}
      className="modal"
      style={{ marginTop: "12vh" }}
      aria-label={t("label")}
      onClose={() => setOpen(false)}
      onCancel={(event) => {
        event.preventDefault();
        setOpen(false);
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) setOpen(false);
      }}
    >
      {open && (
        <div className="modal-panel">
          <div className="relative border-b">
            <Icon name="search" className="pointer-events-none absolute left-5 top-1/2 h-5 w-5 -translate-y-1/2 text-text-faint" />
            <input
              ref={input}
              type="search"
              role="combobox"
              aria-expanded="true"
              aria-controls="quick-search-results"
              aria-activedescendant={items[active] ? `quick-search-${active}` : undefined}
              aria-label={t("label")}
              className="w-full bg-transparent py-4 pl-14 pr-5 text-base outline-none placeholder:text-text-faint"
              placeholder={t("placeholder")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={onInputKey}
            />
          </div>
          <div id="quick-search-results" role="listbox" aria-label={t("label")} className="max-h-[55vh] overflow-y-auto p-2">
            {GROUPS.map((group) => {
              const inGroup = items.filter((item) => item.group === group);
              if (inGroup.length === 0) return null;
              return (
                <div key={group} role="group" aria-label={t(`groups.${group}`)} className="mb-1">
                  <p className="eyebrow px-3 pb-1 pt-2">{t(`groups.${group}`)}</p>
                  {inGroup.map((item) => {
                    const position = items.indexOf(item);
                    const selected = position === active;
                    return (
                      <div
                        key={item.key}
                        id={`quick-search-${position}`}
                        role="option"
                        aria-selected={selected}
                        onMouseMove={() => setActive(position)}
                        onClick={() => go(item)}
                        className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm ${selected ? "bg-surface-2 text-text" : "text-text-muted"}`}
                      >
                        <Icon name={item.icon} className="h-4 w-4 flex-none" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-semibold text-text">{item.label}</span>
                          {item.detail && <span className="block truncate text-xs">{item.detail}</span>}
                        </span>
                        {selected && <Icon name="arrow" className="h-4 w-4 flex-none text-text-faint" />}
                      </div>
                    );
                  })}
                </div>
              );
            })}
            {items.length === 0 && <p className="px-3 py-6 text-center text-sm text-text-muted">{searching ? t("searching") : t("noResults", { query: term })}</p>}
            {searching && items.length > 0 && <p className="px-3 py-2 text-xs text-text-faint">{t("searching")}</p>}
          </div>
          <p className="hidden border-t px-5 py-2.5 text-xs text-text-faint sm:block">{t("hint")}</p>
        </div>
      )}
    </dialog>
  );
}
