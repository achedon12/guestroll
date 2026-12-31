"use client";

import Link from "next/link";
import { useT } from "@/components/I18nProvider";
import { cn } from "@/components/ui";
import { formatNumber } from "@/lib/format";
import type { MessageKey } from "@/lib/i18n/translate";
import type { Totals } from "@/lib/stats";
import { StorageUse } from "./StorageUse";

const TILES: { key: keyof Totals; label: MessageKey; bytes?: boolean }[] = [
  { key: "photos", label: "admin.photos" },
  { key: "guests", label: "admin.guests" },
  { key: "views", label: "admin.views" },
  { key: "downloads", label: "admin.downloads" },
  { key: "bytes", label: "admin.storage", bytes: true },
  { key: "pending", label: "admin.pending" },
];

/**
 * A row of figures, the way a lab ticket lists them: number first, label under.
 * A figure with somewhere to go (`links`) is a link there.
 */
export function StatGrid({ totals, locale, links = {}, maxStorageMb = 0 }: { totals: Totals; locale: string; maxStorageMb?: number; links?: Partial<Record<keyof Totals, string>> }) {
  const t = useT();
  return (
    // One sheet ruled into figures: the hairlines are the sheet showing between tiles.
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl bg-line ring-1 ring-line sm:grid-cols-3 lg:grid-cols-6">
      {TILES.map(({ key, label, bytes }) => (
        <div key={key} className="relative flex min-w-0 flex-col-reverse gap-1 bg-surface px-4 py-4 sm:px-5 sm:py-5">
          <dt className="truncate text-sm text-ink-muted">{t(label)}</dt>
          <dd className={cn("font-display leading-none tabular-nums", bytes && maxStorageMb > 0 ? "text-xl" : "text-[2rem]")}>
            {links[key] ? (
              // The whole tile is the target (a full touch target), the figure keeps the underline.
              <Link
                href={links[key]}
                className="underline decoration-line-2 decoration-2 underline-offset-4 after:absolute after:inset-0 hover:decoration-ink focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ink"
              >
                {formatNumber(totals[key], locale)}
                {/* The link's name is the whole figure ("12 pending"), not the number alone. */}
                <span className="sr-only"> {t(label)}</span>
              </Link>
            ) : bytes ? (
              <StorageUse bytes={totals[key]} maxStorageMb={maxStorageMb} t={t} locale={locale} />
            ) : (
              formatNumber(totals[key] + (key === "downloads" ? totals.zips : 0), locale)
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}
