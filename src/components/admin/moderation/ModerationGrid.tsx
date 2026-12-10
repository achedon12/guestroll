"use client";

/* eslint-disable @next/next/no-img-element -- photos come from an auth-checked route, not a static asset */
import { Clock, Copy, Crown, Focus, Heart, MapPin, Maximize2, MessageSquareDot, MessageSquareOff, MessageSquareText, Play, Star } from "lucide-react";
import { useImperativeHandle, useRef, useState, type KeyboardEvent, type MouseEvent, type Ref } from "react";
import { formatDuration, mediaUrl } from "@/components/guest/PhotoGrid";
import { useLocale, useT } from "@/components/I18nProvider";
import { cn } from "@/components/ui";
import { formatNumber } from "@/lib/format";
import { pluralSuffix } from "@/lib/i18n/plural";
import type { PhotoDto } from "@/lib/photos";
import { flagText, REASON_ICONS } from "./flags";

export type GridKey = "approve" | "hide" | "favorite" | "delete" | "clear";
const KEYS: Record<string, GridKey> = { a: "approve", h: "hide", f: "favorite", Delete: "delete", Backspace: "delete", Escape: "clear" };

interface ModerationGridProps {
  photos: PhotoDto[];
  selected: ReadonlySet<string>;
  /** Place id → name, for the photos sent from a table's code; empty when the list is filtered on one. */
  places?: ReadonlyMap<string, string>;
  /** `range`: shift-click, from the last toggled photo to this one. */
  onToggle: (id: string, range: boolean) => void;
  onOpen: (index: number) => void;
  onPlay: (index: number) => void;
  /** A shortcut pressed on a photo (`a`, `h`, `f`, Delete, Escape). */
  onKey: (key: GridKey, index: number) => void;
  ref?: Ref<HTMLUListElement>;
}

/**
 * The contact sheet: a list of toggle buttons with one tab stop. Arrows move,
 * Space or `x` selects, Enter opens the review view. The name of each photo says
 * who, when and its state, so twenty tiles don't all read "Guest 5".
 */
export function ModerationGrid({ photos, selected, places, onToggle, onOpen, onPlay, onKey, ref }: ModerationGridProps) {
  const t = useT();
  const locale = useLocale();
  const list = useRef<HTMLUListElement>(null);
  useImperativeHandle(ref, () => list.current!, []);
  const [focus, setFocus] = useState(0);
  const at = Math.min(focus, Math.max(photos.length - 1, 0));
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });

  const place = (p: PhotoDto) => (p.spotId ? places?.get(p.spotId) : undefined);
  const describe = (p: PhotoDto) =>
    [
      p.guestName ?? t("admin.anonymous"),
      time.format(new Date(p.createdAt)),
      place(p),
      t(`admin.moderation.tile.${p.status}`),
      p.video && t("admin.moderation.tile.video"),
      p.favorite && t("admin.moderation.tile.favorite"),
      (p.reactions ?? 0) > 0 && t(`admin.moderation.tile.hearts${pluralSuffix(locale, p.reactions!)}`, { n: formatNumber(p.reactions!, locale) }),
      // The automatic checks' flags, with how sure each is; without them, the older hints.
      ...(p.review?.flags.length ? p.review.flags.map((f) => flagText(t, f)) : [p.blurry && t("admin.moderation.tile.blurry"), p.duplicateOf && t("admin.moderation.tile.duplicate")]),
      p.review?.held && t("admin.moderation.auto.heldTile"),
      p.review?.group && t(`admin.moderation.auto.group${pluralSuffix(locale, p.review.group.size)}`, { n: p.review.group.size }),
      p.review?.group?.best && t("admin.moderation.auto.best"),
      p.caption !== undefined && t(`admin.moderation.tile.caption${p.captionStatus === "pending" ? "Pending" : p.captionStatus === "hidden" ? "Hidden" : ""}`, { caption: p.caption }),
    ]
      .filter(Boolean)
      .join(", ");

  const move = (index: number) => {
    const next = Math.max(0, Math.min(photos.length - 1, index));
    setFocus(next);
    list.current?.querySelectorAll<HTMLElement>("[data-tile]")[next]?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.target instanceof HTMLElement && !e.target.dataset.tile) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const tiles = [...(list.current?.querySelectorAll<HTMLElement>("[data-tile]") ?? [])];
    // Columns change with the screen width: count the tiles on the first row.
    const columns = Math.max(1, tiles.filter((el) => el.offsetTop === tiles[0]?.offsetTop).length);
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns }[e.key];
    if (step !== undefined) {
      e.preventDefault();
      return move(at + step);
    }
    if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      return move(e.key === "Home" ? 0 : photos.length - 1);
    }
    const photo = photos[at];
    if (!photo) return;
    if (e.key === " " || e.key === "x") {
      e.preventDefault();
      return onToggle(photo.id, e.shiftKey);
    }
    if (e.key === "Enter") {
      e.preventDefault();
      return onOpen(at);
    }
    const key = KEYS[e.key];
    if (key) {
      e.preventDefault();
      onKey(key, at);
    }
  };

  return (
    <ul ref={list} role="list" aria-label={t("admin.tabs.photos")} onKeyDown={onKeyDown} className="grid grid-cols-3 gap-1 sm:grid-cols-5 lg:grid-cols-8 2xl:grid-cols-10 min-[120rem]:grid-cols-12">
      {photos.map((photo, index) => {
        const isSelected = selected.has(photo.id);
        return (
          <li key={photo.id} className="relative">
            <button
              type="button"
              data-tile
              tabIndex={index === at ? 0 : -1}
              onFocus={() => setFocus(index)}
              onClick={(e: MouseEvent) => onToggle(photo.id, e.shiftKey)}
              onDoubleClick={() => onOpen(index)}
              aria-pressed={isSelected}
              aria-label={describe(photo)}
              className="block aspect-square w-full overflow-hidden bg-sunken select-none focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-ink"
            >
              <img src={mediaUrl(photo.id, "thumb")} alt="" loading="lazy" decoding="async" className={cn("size-full object-cover", photo.status === "hidden" && "opacity-30 grayscale")} />
            </button>
            {photo.video && (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => onPlay(index)}
                className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-ink/80 px-2 py-1 text-xs font-semibold text-canvas tabular-nums hover:bg-ink"
              >
                <Play className="size-3.5 fill-current" aria-hidden />
                <span className="sr-only">{t("admin.moderation.watch")}</span>
                {formatDuration(photo.video.durationMs)}
              </button>
            )}
            {/* A tap selects; this opens the photo full size (a double tap would select it twice first). */}
            {!photo.video && (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => onOpen(index)}
                aria-label={`${t("admin.moderation.openReview")}: ${describe(photo)}`}
                className="group absolute bottom-0 left-0 grid size-10 place-items-center pointer-coarse:size-11 focus-visible:outline-none"
              >
                {/* The circle stays 32 px; the button around it is the touch target (44 px on touch screens). */}
                <span className="grid size-8 place-items-center rounded-full bg-ink/70 text-canvas group-hover:bg-ink group-focus-visible:outline-2 group-focus-visible:outline-canvas">
                  <Maximize2 className="size-4" aria-hidden />
                </span>
              </button>
            )}
            {/* The thick outline in the event's color, and a check: a pale color on a pale photo still reads as picked. */}
            {isSelected && (
              <>
                <span className="pointer-events-none absolute inset-0 ring-4 ring-accent ring-inset" />
                <span className="tile-check" aria-hidden />
              </>
            )}
            {photo.favorite && (
              <span className="pointer-events-none absolute top-1 right-1 grid size-6 place-items-center rounded-full bg-accent text-accent-ink shadow-sm" aria-hidden>
                <Star className="size-3.5 fill-current" />
              </span>
            )}
            {/* The place, above the bottom row of buttons and flags: the tile's full width for its name. */}
            {place(photo) && (
              <span className="pointer-events-none absolute bottom-11 left-1 flex h-6 max-w-[calc(100%-0.5rem)] items-center gap-1 rounded-full bg-surface px-1.5 text-xs font-semibold text-ink shadow-sm pointer-coarse:bottom-12" title={place(photo)} aria-hidden>
                <MapPin className="size-3.5 shrink-0" />
                <span className="truncate">{place(photo)}</span>
              </span>
            )}
            {(photo.review?.flags.length || photo.blurry || photo.duplicateOf || photo.caption !== undefined) && (
              <span className="pointer-events-none absolute right-1 bottom-1 flex gap-1" aria-hidden>
                {/* A caption to read in the review; a dot when it waits for approval. */}
                {photo.caption !== undefined && (
                  <span className={cn("grid size-6 place-items-center rounded-full shadow-sm", photo.captionStatus === "pending" ? "bg-accent text-accent-ink" : "bg-surface text-ink")}>
                    {photo.captionStatus === "pending" ? <MessageSquareDot className="size-3.5" /> : photo.captionStatus === "hidden" ? <MessageSquareOff className="size-3.5" /> : <MessageSquareText className="size-3.5" />}
                  </span>
                )}
                {/* The surest flag and how sure, a crown on the best of a group; the rest is in the tile's name and the review. */}
                {photo.review?.flags.length ? (
                  <>
                    {photo.review.group?.best && (
                      <span className="grid size-6 place-items-center rounded-full bg-accent text-accent-ink shadow-sm ring-1 ring-line ring-inset">
                        <Crown className="size-3.5" />
                      </span>
                    )}
                    <ReviewChip review={photo.review} />
                  </>
                ) : null}
                {photo.blurry && !photo.review?.flags.length && (
                  <span className="grid size-6 place-items-center rounded-full bg-surface text-ink shadow-sm" title={t("admin.moderation.blurryBadge")}>
                    <Focus className="size-3.5" />
                  </span>
                )}
                {photo.duplicateOf && !photo.review?.flags.length && (
                  <span className="grid size-6 place-items-center rounded-full bg-surface text-ink shadow-sm" title={t("admin.moderation.duplicateBadge")}>
                    <Copy className="size-3.5" />
                  </span>
                )}
              </span>
            )}
            {/* Guests' hearts, visible photos only; top left is free there (no pending clock), and a selection's check covers it. */}
            {(photo.reactions ?? 0) > 0 && !isSelected && (
              <span className="pointer-events-none absolute top-1 left-1 flex h-6 items-center gap-1 rounded-full bg-surface px-1.5 text-xs font-semibold text-ink tabular-nums shadow-sm" aria-hidden>
                <Heart className="size-3.5 fill-current text-heart" />
                {formatNumber(photo.reactions!, locale)}
              </span>
            )}
            {photo.status === "pending" && !isSelected && (
              <span className="pointer-events-none absolute top-1 left-1 grid size-6 place-items-center rounded-full bg-surface text-ink shadow-sm" aria-hidden>
                <Clock className="size-3.5" />
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The surest flag of a photo "To review": its icon and how sure, "+1" when there are more. */
function ReviewChip({ review }: { review: NonNullable<PhotoDto["review"]> }) {
  const top = review.flags[0];
  const Icon = REASON_ICONS[top.reason];
  return (
    <span className={cn("flex h-6 items-center gap-1 rounded-full px-1.5 text-xs font-semibold tabular-nums shadow-sm", top.reason === "nudity" ? "bg-ink text-canvas" : "bg-surface text-ink")}>
      <Icon className="size-3.5 shrink-0" />
      {Math.round(top.confidence * 100)}%
      {review.flags.length > 1 && <span className="font-medium">+{review.flags.length - 1}</span>}
    </span>
  );
}
