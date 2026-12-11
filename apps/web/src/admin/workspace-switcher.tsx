"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Icon } from "@kouland/ui";
import { useSession } from "./session";
import { switchWorkspace } from "./workspace";

/**
 * The business this tab works in, at the top of the sidebar. Opening another one reloads the tab in it; other tabs
 * keep their own workspace. Owners also reach the list of every workspace from here.
 */
export function WorkspaceSwitcher() {
  const t = useTranslations("workspaces");
  const { user } = useSession();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const others = user.workspaces.filter((w) => w.id !== user.workspace.id);
  const canOpen = others.length > 0 || user.isOwner;

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const current = (
    <>
      <span className="flex h-8 w-8 flex-none items-center justify-center rounded-md bg-surface-2 text-sm font-bold" aria-hidden="true">
        {user.workspace.name.slice(0, 1).toUpperCase()}
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block text-[0.65rem] font-bold uppercase tracking-wider text-text-faint">{t("current")}</span>
        <span className="block truncate text-sm font-semibold">{user.workspace.name}</span>
      </span>
    </>
  );

  if (!canOpen) return <div className="-mt-2 flex items-center gap-2 rounded-lg border bg-surface px-2 py-1.5">{current}</div>;

  return (
    <div ref={box} className="relative -mt-2" data-tour="workspace">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex w-full items-center gap-2 rounded-lg border bg-surface px-2 py-1.5 hover:border-brand/40"
      >
        {current}
        <Icon name="updown" className="h-4 w-4 flex-none text-text-faint" />
      </button>
      {open && (
        <div role="menu" className="absolute inset-x-0 top-full z-50 mt-1 overflow-hidden rounded-lg border bg-surface shadow-lift">
          {others.length > 0 && (
            <ul className="max-h-72 overflow-y-auto py-1">
              {others.map((workspace) => (
                <li key={workspace.id}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => switchWorkspace(workspace.id)}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-2"
                  >
                    <span className="flex h-6 w-6 flex-none items-center justify-center rounded bg-surface-2 text-xs font-bold" aria-hidden="true">
                      {workspace.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {user.isOwner && (
            <Link
              href="/admin/workspaces"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 border-t px-3 py-2 text-sm font-semibold text-text-muted hover:bg-surface-2 hover:text-text"
            >
              <Icon name="building" className="h-4 w-4" />
              {t("manage")}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
