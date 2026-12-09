"use client";

/* eslint-disable @next/next/no-img-element -- photos come from an auth-checked route, not a static asset */
import { Check, ChevronLeft, ChevronRight, CircleCheck, Crown, EyeOff, Heart, MapPin, Star, StarOff, Trash2, X } from "lucide-react";
import { useEffect } from "react";
import { mediaUrl } from "@/components/guest/PhotoGrid";
import { useLocale, useT } from "@/components/I18nProvider";
import { Badge, Button, Dialog } from "@/components/ui";
import { formatNumber } from "@/lib/format";
import { pluralSuffix } from "@/lib/i18n/plural";
import type { PhotoDto } from "@/lib/photos";
import { flagText, REASON_ICONS } from "./flags";
import { ReviewCaption, type CaptionChange } from "./ReviewCaption";
import type { BulkAction } from "./SelectionBar";

interface ReviewLightboxProps {
  photos: PhotoDto[];
  index: number | null;
  /** How many photos the filter holds in all (more than loaded, perhaps). */
  total: number;
  /** Place id → name; empty when the list is filtered on one place. */
  places?: ReadonlyMap<string, string>;
  busy: boolean;
  onIndex: (index: number) => void;
  onClose: () => void;
  onAction: (action: BulkAction, photo: PhotoDto) => void;
  /** The hosts' hand on the photo's caption; resolves with whether it went through. */
  onCaption: (change: CaptionChange, photo: PhotoDto) => Promise<boolean>;
  /** Opened from "To review": Keep and Keep the best join the actions. */
  review?: boolean;
}

/**
 * One photo at a time, full size, with the actions and their keys: `a` approve,
 * `h` hide, `f` favorite, Delete, ← and → to move. The parent moves on to the
 * next photo after an action.
 */
export function ReviewLightbox({ photos, index, total, places, busy, onIndex, onClose, onAction, onCaption, review = false }: ReviewLightboxProps) {
  const t = useT();
  const locale = useLocale();
  const photo = index === null ? undefined : photos[index];
  const open = photo !== undefined;

  // Preload the next photo: reviewing goes forward.
  useEffect(() => {
    const next = index === null ? undefined : photos[index + 1];
    if (next && !next.video) new Image().src = mediaUrl(next.id, "display");
  }, [index, photos]);

  // On the document, not the dialog: after an action the focused button may turn
  // disabled (last photo), and focus then falls back to the body.
  useEffect(() => {
    if (!photo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented) return;
      if (e.target instanceof HTMLVideoElement || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      // The delete confirmation is open on top: its keys are its own.
      if (document.querySelectorAll("dialog[open]").length > 1) return;
      const actions: Record<string, () => void> = {
        ArrowLeft: () => index! > 0 && onIndex(index! - 1),
        ArrowRight: () => index! < photos.length - 1 && onIndex(index! + 1),
        a: () => onAction("approve", photo),
        h: () => onAction("hide", photo),
        f: () => onAction(photo.favorite ? "unfavorite" : "favorite", photo),
        Delete: () => onAction("delete", photo),
      };
      const run = actions[e.key];
      if (run && !busy) {
        e.preventDefault();
        run();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [photo, index, photos.length, busy, onIndex, onAction]);

  const when = photo ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(photo.createdAt)) : "";
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title={photo ? `${photo.guestName ?? t("admin.anonymous")}, ${t("admin.moderation.review.position", { n: index! + 1, total: Math.max(total, photos.length) })}` : ""}
    >
      {photo && (
        // A column the height of the window at most: the photo takes the room the rest leaves (65% of the
        // window at most, 10rem at least), so the caption never pushes the buttons out of sight.
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="flex shrink-0 flex-wrap items-center gap-2 text-sm text-ink-muted">
            <time dateTime={new Date(photo.createdAt).toISOString()} className="tabular-nums">
              {when}
            </time>
            <Badge tone={photo.status === "visible" ? "ok" : photo.status === "hidden" ? "danger" : "neutral"}>{t(`admin.moderation.tile.${photo.status}`)}</Badge>
            {photo.spotId && places?.get(photo.spotId) && (
              <Badge>
                <MapPin className="size-3.5" aria-hidden />
                <span className="sr-only">{t("admin.spots.filter")}: </span>
                {places.get(photo.spotId)}
              </Badge>
            )}
            {photo.favorite && <Badge tone="accent">{t("admin.moderation.tile.favorite")}</Badge>}
            {(photo.reactions ?? 0) > 0 && (
              <Badge>
                <Heart className="size-3.5 fill-current text-heart" aria-hidden />
                {t(`admin.moderation.tile.hearts${pluralSuffix(locale, photo.reactions!)}`, { n: formatNumber(photo.reactions!, locale) })}
              </Badge>
            )}
            {photo.review?.flags.length
              ? photo.review.flags.map((flag) => {
                  const Icon = REASON_ICONS[flag.reason];
                  return (
                    <Badge key={flag.reason} tone={flag.reason === "nudity" ? "danger" : "neutral"}>
                      <Icon className="size-3.5" aria-hidden />
                      {flagText(t, flag)}
                    </Badge>
                  );
                })
              : photo.blurry && <Badge>{t("admin.moderation.blurryBadge")}</Badge>}
            {photo.review?.group && (
              <Badge tone={photo.review.group.best ? "accent" : "neutral"}>
                {photo.review.group.best && <Crown className="size-3.5" aria-hidden />}
                {[t(`admin.moderation.auto.group${pluralSuffix(locale, photo.review.group.size)}`, { n: photo.review.group.size }), photo.review.group.best && t("admin.moderation.auto.best")].filter(Boolean).join(", ")}
              </Badge>
            )}
            {photo.review?.held && <Badge tone="accent">{t("admin.moderation.auto.held")}</Badge>}
          </div>
          <div className="relative h-[65dvh] min-h-40 shrink bg-sunken">
            {photo.video ? (
              <video key={photo.id} src={mediaUrl(photo.id, "play")} poster={mediaUrl(photo.id, "display")} controls playsInline className="absolute inset-0 size-full object-contain" />
            ) : (
              <img key={photo.id} src={mediaUrl(photo.id, "display")} alt="" className="absolute inset-0 size-full object-contain" />
            )}
          </div>
          {photo.duplicateOf && (
            <div className="flex shrink-0 items-center gap-3 text-sm">
              <img src={mediaUrl(photo.duplicateOf, "thumb")} alt="" className="size-14 object-cover" />
              <span>{t("admin.moderation.review.original")}</span>
            </div>
          )}
          <div className="shrink-0">
            <ReviewCaption photo={photo} busy={busy} onChange={(change) => onCaption(change, photo)} />
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 pt-1">
            <span className="flex gap-1">
              <Button variant="ghost" size="sm" onClick={() => onIndex(index! - 1)} disabled={index === 0} aria-label={t("common.previous")}>
                <ChevronLeft className="size-4" aria-hidden />
              </Button>
              <Button variant="ghost" size="sm" onClick={() => onIndex(index! + 1)} disabled={index === photos.length - 1} aria-label={t("common.next")}>
                <ChevronRight className="size-4" aria-hidden />
              </Button>
            </span>
            <span className="flex flex-wrap gap-2">
              {/* Flagged: keep it as it is (shown, if it was set aside), or keep the best of its group. */}
              {review && !!photo.review?.flags.length && (
                <Button size="sm" onClick={() => onAction("keep", photo)} disabled={busy}>
                  <CircleCheck className="size-4" aria-hidden />
                  {t("admin.moderation.keep")}
                </Button>
              )}
              {review && photo.review?.group && (
                <Button size="sm" variant="secondary" onClick={() => onAction("keepBest", photo)} disabled={busy}>
                  <Crown className="size-4" aria-hidden />
                  {t("admin.moderation.keepBest")}
                </Button>
              )}
              <Button size="sm" variant={review && photo.review?.flags.length ? "secondary" : "primary"} onClick={() => onAction("approve", photo)} disabled={busy} aria-keyshortcuts="a">
                <Check className="size-4" aria-hidden />
                {t("admin.moderation.approve")}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => onAction("hide", photo)} disabled={busy} aria-keyshortcuts="h">
                <EyeOff className="size-4" aria-hidden />
                {t("admin.moderation.hide")}
              </Button>
              <Button size="sm" variant="secondary" onClick={() => onAction(photo.favorite ? "unfavorite" : "favorite", photo)} disabled={busy} aria-keyshortcuts="f">
                {photo.favorite ? <StarOff className="size-4" aria-hidden /> : <Star className="size-4" aria-hidden />}
                {t(photo.favorite ? "admin.moderation.unfavorite" : "admin.moderation.favorite")}
              </Button>
              <Button size="sm" variant="danger" onClick={() => onAction("delete", photo)} disabled={busy} aria-keyshortcuts="Delete">
                <Trash2 className="size-4" aria-hidden />
                {t("admin.moderation.delete")}
              </Button>
              <Button size="sm" variant="ghost" onClick={onClose}>
                <X className="size-4" aria-hidden />
                {t("common.close")}
              </Button>
            </span>
          </div>
        </div>
      )}
    </Dialog>
  );
}
