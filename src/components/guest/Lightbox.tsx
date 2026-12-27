"use client";

/* eslint-disable @next/next/no-img-element -- photos come from an auth-checked route */
import { ChevronLeft, ChevronRight, Download, Heart, MessageSquareText, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "@/components/I18nProvider";
import { buttonClass } from "@/components/ui";
import type { PhotoDto } from "@/lib/photos";
import { HeartButton, HeartCount } from "./HeartButton";
import { mediaUrl } from "./PhotoGrid";

interface LightboxProps {
  photos: PhotoDto[];
  index: number;
  onIndex: (index: number | null) => void;
  canDownload: (photo: PhotoDto) => boolean;
  /** Shown on the guest's own photos while the hosts let guests delete: they can take them back. */
  onDelete?: (photo: PhotoDto) => Promise<void>;
  /** Why the last deletion didn't go through, shown under the top bar. */
  deleteError?: string | null;
  /**
   * While the event takes hearts: the heart button sets or takes back the guest's
   * heart (`on` omitted: the other way round), a double tap on a photo sets it.
   */
  onReact?: (photo: PhotoDto, on?: boolean) => void;
  /** Why the last heart didn't go through, shown under the button. */
  reactError?: string | null;
  /** On the guest's own photos the server lets them caption: write, change or remove it. */
  onCaption?: (photo: PhotoDto) => void;
  /** Without `onReact`: the hearts' count alone (the souvenir album's visitors can't give one). */
  showHearts?: boolean;
}

/** Two taps closer than this are a double tap. */
const DOUBLE_TAP_MS = 300;

export function Lightbox({ photos, index, onIndex, canDownload, onDelete, deleteError, onReact, reactError, onCaption, showHearts }: LightboxProps) {
  const t = useT();
  const [confirming, setConfirming] = useState<string | null>(null);
  // A new key per double tap replays the big heart.
  const [burst, setBurst] = useState<{ id: string; key: number } | null>(null);
  const lastTap = useRef<{ at: number; id: string } | null>(null);
  const photo = photos[index];
  const reactable = onReact !== undefined && photo?.reactions !== undefined;
  const captionable = onCaption !== undefined && photo?.mine === true && photo.captionEditable === true;
  const hearts = !reactable && showHearts === true && (photo?.reactions ?? 0) > 0;

  // Instagram's way: a double tap only ever adds the heart; taking it back is the button's job.
  const onPhotoTap = () => {
    if (!reactable || !photo) return;
    const now = Date.now();
    if (lastTap.current?.id === photo.id && now - lastTap.current.at < DOUBLE_TAP_MS) {
      lastTap.current = null;
      setBurst({ id: photo.id, key: now });
      onReact?.(photo, true);
    } else lastTap.current = { at: now, id: photo.id };
  };
  const go = useCallback((delta: number) => onIndex((index + delta + photos.length) % photos.length), [index, onIndex, photos.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The caption dialog is open on top: its keys (Escape, arrows in the text) are its own.
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") onIndex(null);
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onIndex]);

  if (!photo) return null;
  return (
    <div role="dialog" aria-modal className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white">
      <div className="flex items-center justify-between p-3">
        <span className="text-sm text-white/70">{photo.guestName ?? ""}</span>
        <div className="flex gap-2">
          {onDelete && photo.mine && (
            <button
              type="button"
              onClick={async () => {
                if (confirming !== photo.id) return setConfirming(photo.id);
                setConfirming(null);
                await onDelete(photo);
              }}
              onBlur={() => setConfirming(null)}
              className={buttonClass(confirming === photo.id ? "danger" : "ghost", "sm", confirming === photo.id ? "" : "text-white hover:bg-white/10 hover:text-white")}
            >
              <Trash2 className="size-4" aria-hidden />
              {confirming === photo.id ? t("guest.deleteConfirm") : t("guest.delete")}
            </button>
          )}
          {canDownload(photo) && (
            <a href={mediaUrl(photo.id, "original", true)} className={buttonClass("secondary", "sm")}>
              <Download className="size-4" aria-hidden />
              {t("guest.download")}
            </a>
          )}
          <button type="button" onClick={() => onIndex(null)} className={buttonClass("ghost", "sm", "text-white hover:bg-white/10 hover:text-white")} aria-label={t("common.close")}>
            <X className="size-5" />
          </button>
        </div>
      </div>
      {deleteError && (
        <p role="alert" className="px-4 pb-2 text-center text-sm text-[#ff8a7a]">
          {deleteError}
        </p>
      )}
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-6">
        {photo.video ? (
          // No autoplay: the sound of a toast in a quiet room is the guest's call.
          <video key={photo.id} src={mediaUrl(photo.id, "play")} poster={mediaUrl(photo.id, "display")} controls playsInline preload="metadata" className="max-h-full max-w-full" />
        ) : (
          // `touch-manipulation`: no double-tap zoom, so a double tap reaches the page, at once.
          <img key={photo.id} src={mediaUrl(photo.id, "display")} alt="" onClick={onPhotoTap} className="max-h-full max-w-full touch-manipulation object-contain select-none" />
        )}
        {burst?.id === photo.id && (
          <Heart
            key={burst.key}
            onAnimationEnd={() => setBurst(null)}
            className="heart-burst pointer-events-none absolute size-28 fill-current text-heart drop-shadow-lg"
            aria-hidden
          />
        )}
        {photos.length > 1 && (
          <>
            <button type="button" onClick={() => go(-1)} aria-label={t("common.previous")} className="absolute left-2 grid size-11 place-items-center rounded-full bg-white/10 hover:bg-white/20">
              <ChevronLeft className="size-5" />
            </button>
            <button type="button" onClick={() => go(1)} aria-label={t("common.next")} className="absolute right-2 grid size-11 place-items-center rounded-full bg-white/10 hover:bg-white/20">
              <ChevronRight className="size-5" />
            </button>
          </>
        )}
      </div>
      {(reactable || captionable || hearts || photo.caption) && (
        <div className="flex flex-col items-center gap-2 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {/* Under the photo, as on a print: plain text (never a link), in its own direction. */}
          {photo.caption && (
            <p className="max-w-prose text-center text-[15px] leading-snug text-pretty [overflow-wrap:anywhere]">
              <span dir="auto">{photo.caption}</span>
              {photo.captionStatus === "pending" && <span className="ml-2 text-sm whitespace-nowrap text-white/60">{t("guest.caption.pending")}</span>}
            </p>
          )}
          {hearts && <HeartCount variant="viewer" count={photo.reactions!} />}
          {(reactable || captionable) && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              {captionable && (
                <button type="button" onClick={() => onCaption?.(photo)} className={buttonClass("ghost", "md", "min-h-11 text-white hover:bg-white/10 hover:text-white")}>
                  <MessageSquareText className="size-4" aria-hidden />
                  {t(photo.caption ? "guest.caption.edit" : "guest.caption.add")}
                </button>
              )}
              {reactable && <HeartButton variant="viewer" reacted={photo.reacted ?? false} count={photo.reactions!} onToggle={() => onReact?.(photo)} />}
            </div>
          )}
          {reactable && reactError && (
            <p role="alert" className="text-sm text-[#ff8a7a]">
              {reactError}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
