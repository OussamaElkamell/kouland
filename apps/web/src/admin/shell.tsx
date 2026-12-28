"use client";

import { useEffect, useState, type ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Icon, type IconName } from "@kouland/ui";
import { CRM_LOCALES, type CrmLocale } from "@kouland/contracts";
import { api } from "@/lib/api";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import { LOCALE_NAMES, saveCrmLocale } from "./locale";
import { NotificationBell } from "./notification-bell";
import { QuickSearch, QuickSearchShortcut, openQuickSearch } from "./quick-search";
import { Tour, startTour } from "./tour";
import { BrowserPhoneSwitch } from "./phone/browser-phone";
import { useCan, useSession } from "./session";
import { PlatformMark } from "./ui";
import { WorkspaceSwitcher } from "./workspace-switcher";

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  exact?: boolean;
}

/** Sidebar + top bar around every signed-in CRM screen. On phones the sidebar opens as a drawer. */
export function CrmShell({ children }: { children: ReactNode }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const { user } = useSession();
  const { can, isAdmin } = useCan();
  const [open, setOpen] = useState(false);

  const tq = useTranslations("quickSearch");
  const tw = useTranslations("workspaces");
  useEffect(() => setOpen(false), [pathname]);
  // Esc closes the phone menu.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const main: NavItem[] = [
    { href: "/admin", label: t("dashboard"), icon: "home", exact: true },
    ...(can("CUSTOMERS", "VIEW") ? [{ href: "/admin/customers", label: t("customers"), icon: "users" as const }] : []),
    ...(can("SALES", "VIEW") ? [{ href: "/admin/sales", label: t("sales"), icon: "chart" as const }] : []),
    ...(can("TICKETS", "VIEW") ? [{ href: "/admin/tickets", label: t("tickets"), icon: "ticket" as const }] : []),
    ...(can("TASKS", "VIEW") ? [{ href: "/admin/agenda", label: t("agenda"), icon: "calendar" as const }] : []),
    ...(can("RECRUITMENT", "VIEW") ? [{ href: "/admin/recruitment", label: t("recruitment"), icon: "briefcase" as const }] : []),
    ...(can("HR", "VIEW") || can("ATTENDANCE", "VIEW") ? [{ href: can("HR", "VIEW") ? "/admin/hr/overview" : "/admin/hr/attendance", label: t("hr"), icon: "idcard" as const }] : []),
    ...(user.employeeId ? [{ href: "/admin/my-hr", label: t("myHr"), icon: "star" as const }] : []),
    ...(can("EMAILS", "VIEW") ? [{ href: "/admin/emails", label: t("emails"), icon: "mail" as const }] : []),
    ...(can("PHONE", "VIEW") ? [{ href: "/admin/phone", label: t("phone"), icon: "phone" as const }] : []),
    ...(can("PAYMENTS", "VIEW") ? [{ href: "/admin/payments", label: t("payments"), icon: "money" as const }] : []),
    ...(can("GITHUB", "VIEW") ? [{ href: "/admin/github", label: t("github"), icon: "code" as const }] : []),
  ];
  const settings: NavItem[] = isAdmin
    ? [
        ...(user.isOwner ? [{ href: "/admin/workspaces", label: t("workspaces"), icon: "building" as const }] : []),
        { href: "/admin/settings/workspace", label: t("workspaceSettings"), icon: "building" },
        { href: "/admin/settings/platforms", label: t("platformSettings"), icon: "globe" },
        { href: "/admin/settings/departments", label: t("departments"), icon: "briefcase" },
        { href: "/admin/settings/emails", label: t("emailSettings"), icon: "mail" },
        { href: "/admin/settings/phone", label: t("phoneSettings"), icon: "phone" },
        { href: "/admin/settings/github", label: t("githubSettings"), icon: "code" },
        { href: "/admin/settings/users", label: t("users"), icon: "lock" },
      ]
    : [];
  const isActive = (item: NavItem) => (item.exact ? pathname === item.href : pathname.startsWith(item.href));

  const sidebar = (
    // `relative`: hidden labels (sr-only, position absolute) stay inside this scroll area instead of making the page taller.
    <nav aria-label={t("label")} className="relative flex h-full flex-col gap-6 overflow-y-auto px-4 py-5">
      <div className="flex items-center justify-between gap-2">
        <Link href="/admin" className="flex items-center gap-2 px-2">
          <Image src="/brand/kouland-technology-logo.png" alt="Kouland Technology, Inc." width={828} height={261} className="h-8 w-auto" priority />
          <span className="rounded-md border px-1.5 py-0.5 text-[0.65rem] font-bold uppercase tracking-wider text-text-muted">CRM</span>
        </Link>
        <span className="hidden lg:block" data-tour="notifications">
          <NotificationBell placement="right" />
        </span>
      </div>

      <WorkspaceSwitcher />

      <button
        type="button"
        data-tour="search"
        onClick={() => {
          setOpen(false);
          openQuickSearch();
        }}
        className="-mt-2 flex items-center gap-2 rounded-lg border bg-surface px-3 py-2 text-left text-sm text-text-faint hover:border-brand/40 hover:text-text-muted"
      >
        <Icon name="search" className="h-4 w-4 flex-none" />
        <span className="flex-1 truncate">{tq("button")}</span>
        <span className="hidden lg:inline">
          <QuickSearchShortcut />
        </span>
      </button>

      <ul className="flex flex-col gap-1" data-tour="menu">
        {main.map((item) => (
          <li key={item.href} data-tour={`nav-${item.href.split("/")[2] ?? "dashboard"}`}>
            <Link href={item.href} className={`sidebar-link ${isActive(item) ? "active" : ""}`} aria-current={isActive(item) ? "page" : undefined}>
              <Icon name={item.icon} className="h-[1.125rem] w-[1.125rem]" />
              {item.label}
            </Link>
          </li>
        ))}
      </ul>

      {user.platforms.length > 0 && (
        <div data-tour="platforms">
          <p className="eyebrow mb-2 px-2">{t("platforms")}</p>
          <ul className="flex flex-col gap-1">
            {user.platforms.map((platform) => {
              const href = `/admin/p/${platform.slug}`;
              const active = pathname.startsWith(href);
              return (
                <li key={platform.id}>
                  <Link href={href} className={`sidebar-link ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}>
                    <span className="flex h-[1.125rem] w-[1.125rem] items-center justify-center" aria-hidden="true">
                      <PlatformMark platform={platform} size={18} dot={10} />
                    </span>
                    <span className="truncate">{platform.name}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {settings.length > 0 && (
        <div>
          <p className="eyebrow mb-2 px-2">{t("settings")}</p>
          <ul className="flex flex-col gap-1">
            {settings.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className={`sidebar-link ${isActive(item) ? "active" : ""}`} aria-current={isActive(item) ? "page" : undefined}>
                  <Icon name={item.icon} className="h-[1.125rem] w-[1.125rem]" />
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <AccountBox />
    </nav>
  );

  return (
    <div className="min-h-screen bg-bg lg:grid lg:grid-cols-[16.5rem_minmax(0,1fr)] print:block print:bg-white">
      <aside className="sticky top-0 z-40 hidden h-screen border-r bg-bg-alt lg:block print:!hidden">{sidebar}</aside>

      {/* Phone and tablet: top bar with a menu button, sidebar as a drawer. */}
      <div className="sticky top-0 z-30 flex items-center justify-between border-b bg-bg-alt/95 px-4 py-3 backdrop-blur lg:hidden print:!hidden">
        <Link href="/admin" className="flex items-center gap-2">
          <Image src="/brand/kouland-technology-logo.png" alt="Kouland Technology, Inc." width={828} height={261} className="h-7 w-auto" />
        </Link>
        <div className="flex items-center gap-1">
          <button type="button" className="btn btn-ghost btn-sm !px-2" onClick={openQuickSearch} aria-label={tq("button")}>
            <Icon name="search" className="h-5 w-5" />
          </button>
          <NotificationBell />
          <button type="button" className="btn btn-ghost btn-sm !px-2" onClick={() => setOpen(true)} aria-label={t("open")} aria-expanded={open}>
            <Icon name="menu" className="h-5 w-5" />
          </button>
        </div>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label={t("label")}>
          <button type="button" className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} aria-label={t("close")} />
          <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] border-r bg-bg-alt shadow-lift">{sidebar}</div>
        </div>
      )}

      <Tour />
      <QuickSearch
        pages={[
          ...main.map(({ href, label, icon }) => ({ href, label, icon })),
          ...user.platforms.map((platform) => ({ href: `/admin/p/${platform.slug}`, label: platform.name, icon: "globe" as const })),
          ...settings.map(({ href, label, icon }) => ({ href, label: `${t("settings")} · ${label}`, icon })),
        ]}
      />

      <main className="min-w-0 px-4 py-6 sm:px-6 lg:px-10 lg:py-8 print:p-0">
        <div className="mx-auto max-w-6xl">
          {isAdmin && user.workspace.onboardingLeft.length > 0 && !pathname.startsWith("/admin/setup") && (
            <div className="card mb-6 flex flex-wrap items-center justify-between gap-3 border-brand/40 p-4 print:hidden">
              <p className="text-sm">{tw("setupBanner", { count: user.workspace.onboardingLeft.length })}</p>
              <Link href="/admin/setup" className="btn btn-primary btn-sm">
                {tw("continueSetup")}
              </Link>
            </div>
          )}
          {children}
        </div>
      </main>
    </div>
  );
}

/** Signed-in account at the bottom of the sidebar: language, theme, own account, sign out. */
function AccountBox() {
  const t = useTranslations("nav");
  const router = useRouter();
  const locale = useLocale();
  const { user, signOut, refresh } = useSession();

  async function changeLocale(next: CrmLocale) {
    saveCrmLocale(next);
    await api.auth.updateMe({ locale: next }).catch(() => undefined);
    await refresh();
    router.refresh();
  }

  function toggleTheme() {
    const dark = document.documentElement.classList.toggle("dark");
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, dark ? "dark" : "light");
    } catch {
      /* private mode */
    }
  }

  return (
    <div className="mt-auto flex flex-col gap-3 border-t pt-4" data-tour="account">
      <BrowserPhoneSwitch />
      <Link href="/admin/account" className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-surface-2">
        <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-surface-2 text-sm font-bold">
          {user.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{user.name}</span>
          <span className="block truncate text-xs text-text-muted">{t(`role.${user.role}`)}</span>
        </span>
      </Link>
      <div className="flex items-center gap-2 px-1">
        <label htmlFor="crm-language" className="sr-only">
          {t("language")}
        </label>
        <select id="crm-language" className="select !py-1.5 text-xs" value={locale} onChange={(event) => void changeLocale(event.target.value as CrmLocale)}>
          {CRM_LOCALES.map((code) => (
            <option key={code} value={code}>
              {LOCALE_NAMES[code]}
            </option>
          ))}
        </select>
        <button type="button" onClick={toggleTheme} className="btn btn-ghost btn-sm !px-2.5" aria-label={t("theme")} title={t("theme")}>
          <Icon name="sun" className="hidden h-[1.125rem] w-[1.125rem] dark:block" />
          <Icon name="moon" className="h-[1.125rem] w-[1.125rem] dark:hidden" />
        </button>
      </div>
      <button type="button" onClick={startTour} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm font-semibold text-text-muted hover:bg-surface-2 hover:text-text">
        <Icon name="bulb" className="h-[1.125rem] w-[1.125rem]" />
        {t("tour")}
      </button>
      <button type="button" className="btn btn-outline btn-sm w-full" onClick={() => void signOut()}>
        {t("signOut")}
      </button>
    </div>
  );
}
