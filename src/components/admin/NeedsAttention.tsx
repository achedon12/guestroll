import { CalendarDays, Clock, Images } from "lucide-react";
import Link from "next/link";
import { accentStyle } from "@/components/EventTheme";
import type { AttentionItem } from "@/lib/events";
import type { Translate } from "@/lib/i18n/translate";

/**
 * The dashboard's first block: each line is an event and what it's waiting for,
 * linking straight to where that's done. Nothing to do: nothing shown. The
 * photos to approve are the one action in the event's own color, so the block
 * reads at a glance as "do this first".
 */
export function NeedsAttention({ items, t, locale }: { items: AttentionItem[]; t: Translate; locale: string }) {
  if (items.length === 0) return null;
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });
  return (
    <section aria-labelledby="attention" className="space-y-4">
      <h2 id="attention" className="font-display text-2xl">
        {t("admin.attention.title")}
      </h2>
      <ul className="divide-y divide-line overflow-hidden rounded-xl bg-surface ring-1 ring-line">
        {items.map((item) => (
          <li key={item.id} style={accentStyle(item.accentColor)} className="relative flex flex-wrap items-center gap-x-4 gap-y-1 py-2 pr-3 pl-5 sm:py-3 sm:pr-4">
            {/* The event's color down the row's edge: which event, before reading its name. */}
            <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-accent shadow-[inset_-1px_0_0_var(--color-line)]" />
            <div className="flex min-w-[min(100%,12rem)] flex-1 flex-col">
              <Link href={`/admin/events/${item.id}`} className="flex min-h-11 items-center font-semibold break-words underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink pointer-fine:min-h-8">
                {item.name}
              </Link>
              {(item.closesAt !== null || item.today) && (
                <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-soft">
                  {item.closesAt !== null && (
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="size-4 text-ink-muted" aria-hidden />
                      <span className="tabular-nums">{t("admin.attention.closes", { time: time.format(item.closesAt) })}</span>
                    </span>
                  )}
                  {item.today && (
                    <span className="inline-flex items-center gap-1.5">
                      <CalendarDays className="size-4 text-ink-muted" aria-hidden />
                      {t("admin.attention.today")}
                    </span>
                  )}
                </span>
              )}
            </div>
            {item.pending > 0 && (
              <Link
                href={`/admin/events/${item.id}?tab=photos`}
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-ink ring-1 ring-line ring-inset transition-[filter] hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink sm:h-10"
              >
                <Images className="size-4" aria-hidden />
                <span className="tabular-nums">{t("admin.attention.pending", { n: item.pending.toLocaleString(locale) })}</span>
              </Link>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
