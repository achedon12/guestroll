"use client";

import { Bell, Database, Gauge, UserRound, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useT } from "@/components/I18nProvider";
import { cn } from "@/components/ui";
import type { MessageKey } from "@/lib/i18n/translate";

export type SettingsArea = "account" | "team" | "notifications" | "data" | "system";

const AREAS: { key: SettingsArea; icon: typeof Bell; owner: boolean }[] = [
  { key: "account", icon: UserRound, owner: false },
  { key: "team", icon: Users, owner: true },
  { key: "notifications", icon: Bell, owner: true },
  { key: "data", icon: Database, owner: true },
  { key: "system", icon: Gauge, owner: true },
];

/** Each area with what needs attention in it, so the owner sees it before opening it. */
export function SettingsNav({ owner, attention }: { owner: boolean; attention: Partial<Record<SettingsArea, { text: string; tone: "warn" | "info" }>> }) {
  const t = useT();
  const pathname = usePathname();
  const areas = AREAS.filter((a) => owner || !a.owner);
  const activeRef = useRef<HTMLAnchorElement>(null);
  // On a phone the areas are a row that scrolls sideways: the current one must not sit off screen.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname]);
  // `relative`: the sr-only notes are absolutely placed; without a positioned
  // ancestor they sat against <body> and widened the page on phones.
  return (
    <nav aria-label={t("admin.settings")} className="relative -mx-(--admin-gutter) overflow-x-auto px-(--admin-gutter) md:mx-0 md:overflow-visible md:px-0">
      <ul role="list" className="flex gap-1 md:flex-col">
        {areas.map(({ key, icon: Icon }) => {
          const active = pathname.endsWith(`/settings/${key}`);
          const note = attention[key];
          return (
            <li key={key} className="shrink-0">
              <Link
                ref={active ? activeRef : undefined}
                href={`/admin/settings/${key}`}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-start gap-3 rounded-lg px-3 py-2.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink",
                  // As in the top bar: the current area in ink, so it reads whatever the theme.
                  active ? "bg-ink text-canvas" : "text-ink-soft hover:bg-surface hover:text-ink",
                )}
              >
                <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="min-w-0">
                  <span className="block text-[15px] font-semibold whitespace-nowrap">{t(`admin.settingsNav.${key}` as MessageKey)}</span>
                  {note && (
                    <span className={cn("mt-0.5 hidden items-center gap-1.5 text-xs md:flex", active ? "text-canvas/80" : note.tone === "warn" ? "text-danger" : "text-ink-muted")}>
                      <span className={cn("size-1.5 rounded-full", note.tone === "warn" ? "bg-danger" : "bg-accent")} aria-hidden />
                      {note.text}
                    </span>
                  )}
                </span>
                {note && (
                  <>
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full md:hidden", note.tone === "warn" ? "bg-danger" : "bg-accent")} aria-hidden />
                    {/* A label on a bare span isn't reliably read: the note is text in the link. */}
                    <span className="sr-only md:hidden">, {note.text}</span>
                  </>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
