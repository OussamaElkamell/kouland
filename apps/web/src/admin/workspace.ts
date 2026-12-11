/**
 * Each CRM browser tab works in one workspace, kept in sessionStorage (per tab), so two tabs can show two businesses
 * side by side. The API gets it with every request (X-Workspace). Links from emails carry `?ws=` to open the right
 * workspace; it is taken from the address on load.
 */

const KEY = "kouland_ws";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** The workspace this tab works in, or null to let the API pick the account's last one. */
export function tabWorkspace(): string | null {
  return storage()?.getItem(KEY) ?? null;
}

export function pinWorkspace(id: string): void {
  storage()?.setItem(KEY, id);
}

export function unpinWorkspace(): void {
  storage()?.removeItem(KEY);
}

/** Moves `?ws=` from the address into the tab, so a link from an email opens its workspace. */
export function takeWorkspaceFromUrl(): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  const ws = url.searchParams.get("ws");
  if (!ws) return;
  pinWorkspace(ws);
  url.searchParams.delete("ws");
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}

/** Opens another workspace in this tab: a full reload, so no screen keeps the previous workspace's data. */
export function switchWorkspace(id: string, path = "/admin"): void {
  pinWorkspace(id);
  window.location.assign(path);
}

/** Only CRM screens send a workspace; the public website never does. */
export function crmWorkspace(): string | null {
  if (typeof window === "undefined" || !window.location.pathname.startsWith("/admin")) return null;
  return tabWorkspace();
}
