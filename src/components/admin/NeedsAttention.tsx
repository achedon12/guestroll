import { CalendarDays, Clock, Images } from "lucide-react";
import Link from "next/link";
import { accentStyle } from "@/components/EventTheme";
import type { AttentionItem } from "@/lib/events";
import type { Translate } from "@/lib/i18n/translate";

/**
 * The dashboard's first block: each line is an event and what it's waiting for,
 * linking straight to where that's done. Nothing to do: nothing shown.
 */
export function NeedsAttention({ items, t, locale }: { items: AttentionItem[]; t: Translate; locale: string }) {
  if (items.length === 0) return null;
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });
  return (
    <section aria-labelledby="attention" className="space-y-3">
      <h2 id="attention" className="text-xl font-bold tracking-tight">
        {t("admin.attention.title")}
      </h2>
      <ul className="divide-y divide-line rounded-xl bg-surface ring-1 ring-line">
        {items.map((item) => (
          <li key={item.id} style={accentStyle(item.accentColor)} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
            <Link href={`/admin/events/${item.id}`} className="flex min-w-[min(100%,12rem)] flex-1 items-center gap-3 font-semibold hover:underline">
              <span className="size-3 shrink-0 rounded-full bg-accent ring-1 ring-black/10" aria-hidden />
              <span className="truncate">{item.name}</span>
            </Link>
            <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              {item.pending > 0 && (
                <Link href={`/admin/events/${item.id}?tab=photos`} className="inline-flex min-h-11 items-center gap-1.5 font-medium text-ink underline-offset-4 hover:underline sm:min-h-0">
                  <Images className="size-4 text-ink-muted" aria-hidden />
                  <span className="tabular-nums">{t("admin.attention.pending", { n: item.pending.toLocaleString(locale) })}</span>
                </Link>
              )}
              {item.closesAt !== null && (
                <span className="inline-flex items-center gap-1.5 text-ink-soft">
                  <Clock className="size-4 text-ink-muted" aria-hidden />
                  <span className="tabular-nums">{t("admin.attention.closes", { time: time.format(item.closesAt) })}</span>
                </span>
              )}
              {item.today && (
                <span className="inline-flex items-center gap-1.5 text-ink-soft">
                  <CalendarDays className="size-4 text-ink-muted" aria-hidden />
                  {t("admin.attention.today")}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
