"use client";

import { CalendarDays, LayoutDashboard, LogOut, Settings } from "lucide-react";
import Link from "next/link";
import { useSyncExternalStore, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useT } from "@/components/I18nProvider";
import { cn } from "@/components/ui";
import { api } from "@/lib/client/api";
import { useConfirmLeave } from "./UnsavedChanges";

/** Whether a media query matches; false on the server (and so on the first paint). */
function useMedia(query: string) {
  return useSyncExternalStore(
    (change) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", change);
      return () => list.removeEventListener("change", change);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/**
 * The top bar. What doesn't change with the page (the brand, the language and
 * theme pickers, the account) is rendered on the server and handed in, so this
 * component's script is only the links and signing out.
 */
export function AdminNav({ appName, brand, tools, account }: { appName: string; brand: ReactNode; tools: ReactNode; account: ReactNode }) {
  const t = useT();
  const pathname = usePathname();
  const router = useRouter();
  const confirmLeave = useConfirmLeave();
  // Where a label is hidden (links below lg, signing out below xl), its tooltip says it instead.
  const labelsShown = useMedia("(min-width: 64rem)");
  const signOutShown = useMedia("(min-width: 80rem)");

  const links = [
    { href: "/admin", label: t("admin.dashboard"), icon: LayoutDashboard, active: pathname === "/admin" },
    { href: "/admin/events", label: t("admin.events"), icon: CalendarDays, active: pathname.startsWith("/admin/events") },
    { href: "/admin/settings", label: t("admin.settings"), icon: Settings, active: pathname.startsWith("/admin/settings") },
  ];

  async function signOut() {
    // Signing out leaves the page too: unsaved edits ask first, as a link would.
    if (!(await confirmLeave())) return;
    // Consciously ignored: the login page comes next either way, and a session the
    // server failed to end is refused there all the same once its cookie is gone.
    await api("/api/admin/logout", { method: "POST" }).catch(() => undefined);
    router.replace("/admin/login");
    router.refresh();
  }

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface">
      {/* Edge to edge, on the page's gutters. Nothing in it scrolls: below lg the links share the room left by the brand and sign-out. */}
      <div className="flex h-16 items-center gap-1 px-(--admin-gutter) sm:gap-2">
        <Link href="/admin" aria-label={appName} className="flex min-h-11 shrink-0 items-center rounded-md px-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink sm:mr-2 lg:mr-4">
          {brand}
        </Link>
        <nav className="flex min-w-0 flex-1 items-center gap-1">
          {links.map(({ href, label, icon: Icon, active }) => (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              title={labelsShown ? undefined : label}
              className={cn("nav-pill flex-1 lg:flex-none", active ? "bg-ink font-semibold text-canvas" : "text-ink-soft hover:bg-sunken hover:text-ink")}
            >
              <Icon className="size-4.5 shrink-0" aria-hidden />
              {/* Icon only below lg (German and French labels don't fit beside the pickers), still the link's name for screen readers. */}
              <span className="sr-only lg:not-sr-only">{label}</span>
            </Link>
          ))}
        </nav>
        {/* On phones these live in Settings: the bar keeps its room for navigation. */}
        <div className="hidden shrink-0 items-center gap-2 md:flex">{tools}</div>
        {account}
        <button
          type="button"
          onClick={signOut}
          title={signOutShown ? undefined : t("admin.signOut")}
          className="nav-pill text-ink-soft hover:bg-sunken hover:text-ink"
        >
          <LogOut className="size-4.5 shrink-0" aria-hidden />
          <span className="sr-only xl:not-sr-only">{t("admin.signOut")}</span>
        </button>
      </div>
    </header>
  );
}
