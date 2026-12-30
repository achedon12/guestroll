/* eslint-disable @next/next/no-img-element -- photos come from an auth-checked route, not a static asset */
import { ArrowDown, CalendarPlus, Lock } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { accentStyle } from "@/components/EventTheme";
import type { Translate } from "@/lib/i18n/translate";
import { Badge } from "@/components/ui";
import { EmptyPanel } from "./EmptyPanel";
import { DateStamp } from "./DateStamp";
import type { EventSummary } from "@/lib/events";
import { formatNumber } from "@/lib/format";
import { StorageUse } from "./StorageUse";

interface EventListProps {
  events: EventSummary[];
  t: Translate;
  locale: string;
  emptyHint?: string;
  /** `cards` for the dashboard's active events (three at most), `table` for the others and the full list. */
  layout?: "cards" | "table";
  /** Newest approved photo ids per event, shown as prints on its card. */
  covers?: Record<string, string[]>;
  /** What fills the space when there is no event at all (the owner's "New event"). */
  emptyAction?: ReactNode;
  /** The full list: its storage column is a link that sorts by it, or back to the newest first. */
  storageSort?: { active: boolean; href: string };
}

/**
 * Rendered on the server: the list ships no script of its own, only the links.
 */
export function EventList({ events, t, locale, emptyHint, layout = "table", covers = {}, emptyAction, storageSort }: EventListProps) {
  if (events.length === 0) {
    return (
      <EmptyPanel icon={CalendarPlus} action={emptyAction}>
        {emptyHint ?? t("admin.noEvents")}
      </EmptyPanel>
    );
  }

  // Above the card's or the row's link: the badge goes straight to the photos waiting.
  const pendingBadge = (event: EventSummary) =>
    event.pendingCount > 0 && (
      <Link
        href={`/admin/events/${event.id}?tab=photos`}
        className="relative z-10 inline-flex min-h-11 items-center rounded-full tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink hover:underline sm:min-h-0"
      >
        <Badge tone="accent">{t("admin.attention.pending", { n: event.pendingCount })}</Badge>
      </Link>
    );
  const status = (event: EventSummary) => <Badge tone={event.acceptingUploads ? "ok" : "neutral"}>{event.acceptingUploads ? t("admin.open") : t("admin.closed")}</Badge>;

  if (layout === "cards") {
    return (
      // One row from lg: the dashboard hands in three cards at most. Each card keeps its own height, so one
      // without photos doesn't open a gap under its figures to match one with prints.
      <ul role="list" className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {events.map((event) => {
          const prints = covers[event.id] ?? [];
          return (
            <li
              key={event.id}
              style={accentStyle(event.accentColor)}
              className="group relative flex flex-col overflow-hidden rounded-xl sm:max-lg:last:odd:col-span-2 bg-surface ring-1 ring-line transition-[box-shadow,transform] hover:shadow-lift motion-safe:hover:-translate-y-0.5"
            >
              {/* The event's color along the top, with an edge so a color as pale or as dark as the page still shows. */}
              <span aria-hidden className="h-1.5 bg-accent shadow-[inset_0_-1px_0_var(--color-line)]" />
              <div className="flex flex-1 flex-col gap-2.5 p-4">
                {/* The date's row is kept on every card, so the names line up across a row. */}
                <div className="flex h-6 items-center">{event.eventDate && <DateStamp date={event.eventDate} />}</div>
                <h3 className="-mt-1.5 text-lg leading-snug font-bold tracking-tight break-words">
                  <Link
                    href={`/admin/events/${event.id}`}
                    className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ink"
                  >
                    {event.name}
                  </Link>
                  {event.hasAccessCode && <Lock className="ml-1.5 inline size-3.5 align-baseline text-ink-muted" aria-label={t("admin.form.accessCode")} />}
                </h3>
                {/* Figures and state on one row when they fit: a phone scrolls past three cards, not three screens. */}
                <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
                  <dl className="flex gap-6 text-sm">
                    <div className="flex flex-col-reverse">
                      <dt className="text-ink-muted">{t("admin.photos")}</dt>
                      <dd className="font-display text-2xl tabular-nums">{formatNumber(event.photoCount, locale)}</dd>
                    </div>
                    <div className="flex flex-col-reverse">
                      <dt className="text-ink-muted">{t("admin.storage")}</dt>
                      <dd className="font-display text-2xl tabular-nums"><StorageUse bytes={event.bytes} maxStorageMb={event.maxStorageMb} t={t} locale={locale} /></dd>
                    </div>
                  </dl>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {status(event)}
                    {pendingBadge(event)}
                  </div>
                </div>
              </div>
              {/* Its newest approved photos as prints on the camera body, when it has some: never an empty slab of color. */}
              {prints.length > 0 && (
                <div aria-hidden className="flex h-16 items-center gap-2 bg-accent px-4 ring-1 ring-line ring-inset sm:h-24">
                  {prints.map((id) => (
                    <span key={id} className="print size-11 shrink-0 sm:size-16">
                      <img src={`/api/media/${id}?v=thumb`} alt="" width={64} height={64} loading="lazy" decoding="async" className="size-full object-cover" />
                    </span>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    // relative: the status header's screen-reader label is positioned, and must stay inside the scroll box.
    <div className="relative overflow-x-auto rounded-xl bg-surface ring-1 ring-line">
      <table className="w-full text-left text-[15px]">
        <thead className="border-b border-line bg-sunken/50 text-sm text-ink-muted">
          <tr>
            <th scope="col" className="py-3 pr-3 pl-4 font-medium sm:pl-5">{t("admin.form.name")}</th>
            <th scope="col" className="hidden px-3 py-3 font-medium sm:table-cell">{t("admin.form.date")}</th>
            <th scope="col" className="px-3 py-3 text-right font-medium">{t("admin.photos")}</th>
            <th scope="col" aria-sort={storageSort?.active ? "descending" : undefined} className="hidden px-3 py-3 text-right font-medium md:table-cell">
              {storageSort ? (
                <Link href={storageSort.href} title={t(storageSort.active ? "admin.eventList.sortNewest" : "admin.eventList.sortStorage")} className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-ink">
                  {t("admin.storage")}
                  {storageSort.active && <ArrowDown className="size-3.5" aria-hidden />}
                </Link>
              ) : (
                t("admin.storage")
              )}
            </th>
            <th scope="col" className="hidden py-3 pr-4 pl-3 font-medium sm:table-cell sm:pr-5"><span className="sr-only">{t("admin.eventList.status")}</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {events.map((event) => (
            <tr key={event.id} style={accentStyle(event.accentColor)} className="relative transition-colors hover:bg-sunken/60">
              <td className="py-3.5 pr-3 pl-4 sm:pl-5">
                <Link href={`/admin/events/${event.id}`} className="flex min-h-8 items-center gap-3 font-semibold after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ink">
                  {/* The event's color, as a strip of its camera body. */}
                  <span className="h-8 w-1.5 shrink-0 rounded-full bg-accent ring-1 ring-line ring-inset" aria-hidden />
                  {/* Wraps between words; a single long word (German) breaks on a phone only when it cannot fit. */}
                  <span className="min-w-0 break-words max-sm:hyphens-auto max-sm:[overflow-wrap:anywhere]">{event.name}</span>
                  {event.hasAccessCode && <Lock className="size-3.5 shrink-0 text-ink-muted" aria-label={t("admin.form.accessCode")} />}
                </Link>
                {/* On a phone the state sits under the name: a column of its own would push the row sideways. */}
                <span className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-[1.125rem] sm:hidden">
                  {status(event)}
                  {pendingBadge(event)}
                </span>
                <span className="mt-1.5 block pl-[1.125rem] text-sm tabular-nums text-ink-muted md:hidden">
                  <span className="sr-only">{t("admin.storage")} </span>
                  <StorageUse bytes={event.bytes} maxStorageMb={event.maxStorageMb} t={t} locale={locale} />
                </span>
              </td>
              <td className="hidden px-3 py-3.5 sm:table-cell">{event.eventDate && <DateStamp date={event.eventDate} />}</td>
              <td className="px-3 py-3.5 text-right font-semibold tabular-nums">{formatNumber(event.photoCount, locale)}</td>
              <td className="hidden px-3 py-3.5 text-right tabular-nums text-ink-soft md:table-cell"><StorageUse bytes={event.bytes} maxStorageMb={event.maxStorageMb} t={t} locale={locale} /></td>
              <td className="hidden py-3.5 pr-4 pl-3 sm:table-cell sm:pr-5">
                <span className="flex flex-wrap justify-end gap-1.5">
                  {pendingBadge(event)}
                  {status(event)}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
