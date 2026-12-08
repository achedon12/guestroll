"use client";

/* eslint-disable @next/next/no-img-element -- photos come from an auth-checked route, not a static asset */
import { Heart } from "lucide-react";
import { mediaUrl } from "@/components/guest/PhotoGrid";
import { useLocale, useT } from "@/components/I18nProvider";
import { formatNumber } from "@/lib/format";
import { pluralSuffix } from "@/lib/i18n/plural";
import type { ReactionStats } from "@/lib/reactions";

/** The guests' hearts on one event: how many in all, and the photos with the most. */
export function MostLoved({ reactions }: { reactions: ReactionStats }) {
  const t = useT();
  const locale = useLocale();
  if (reactions.total === 0) return <p className="text-sm text-ink-muted">{t("admin.reactions.none")}</p>;
  return (
    <div className="space-y-4">
      <p className="flex items-baseline gap-2">
        <span className="font-display text-[2rem] leading-none tabular-nums">{formatNumber(reactions.total, locale)}</span>
        <span className="text-sm text-ink-muted">{t(`admin.reactions.total${pluralSuffix(locale, reactions.total)}`)}</span>
      </p>
      <ol className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        {reactions.top.map((photo) => {
          const name = photo.guestName ?? t("admin.anonymous");
          const hearts = t(`admin.moderation.tile.hearts${pluralSuffix(locale, photo.reactions)}`, { n: formatNumber(photo.reactions, locale) });
          return (
            <li key={photo.id} className="relative">
              <img src={mediaUrl(photo.id, "thumb")} alt={`${name}, ${hearts}`} loading="lazy" decoding="async" className="aspect-square w-full bg-sunken object-cover" />
              <span className="pointer-events-none absolute top-1 left-1 flex h-6 items-center gap-1 rounded-full bg-surface px-1.5 text-xs font-semibold text-ink tabular-nums shadow-sm" aria-hidden>
                <Heart className="size-3.5 fill-current text-heart" />
                {formatNumber(photo.reactions, locale)}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
