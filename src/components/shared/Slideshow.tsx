"use client";

/* eslint-disable @next/next/no-img-element -- photos come from an auth-checked route */
import { ChevronLeft, ChevronRight, Pause, Play, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { mediaUrl } from "@/components/guest/PhotoGrid";
import { useT } from "@/components/I18nProvider";
import { buttonClass } from "@/components/ui";
import type { PhotoDto } from "@/lib/photos";

/** Seconds each photo stays: long enough to look, short enough to keep a room watching. */
const SECONDS = 5;

/**
 * The souvenir album as a slideshow, full screen: one photo after the other,
 * with its caption, every five seconds. Space pauses, the arrows move, Escape
 * closes. Videos stay in the album: a slideshow is for stills.
 */
export function Slideshow({ photos, onClose }: { photos: PhotoDto[]; onClose: () => void }) {
  const t = useT();
  const stills = photos.filter((p) => !p.video);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const close = useRef<HTMLButtonElement>(null);
  const photo = stills[index];
  const count = stills.length;
  const go = useCallback((delta: number) => setIndex((i) => (i + delta + count) % count), [count]);

  useEffect(() => {
    // Focus inside the dialog, and back on the button that opened it when it closes.
    const opener = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => opener?.focus();
  }, []);

  useEffect(() => {
    if (!playing || count < 2) return;
    const timer = setTimeout(() => go(1), SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [playing, index, go, count]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === " " && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose]);

  if (!photo) return null;
  const next = stills[(index + 1) % stills.length];
  return (
    <div role="dialog" aria-modal aria-label={t("souvenir.slideshow")} className="fixed inset-0 z-50 flex flex-col bg-black text-white">
      <div className="flex items-center justify-between gap-3 p-3">
        <p className="text-sm text-white/70 tabular-nums" aria-live="polite">
          {t("souvenir.slideOf", { n: index + 1, total: stills.length })}
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={() => setPlaying((p) => !p)} className={buttonClass("ghost", "sm", "min-h-11 text-white hover:bg-white/10 hover:text-white")} aria-pressed={!playing}>
            {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
            {playing ? t("souvenir.pause") : t("souvenir.play")}
          </button>
          <button ref={close} type="button" onClick={onClose} className={buttonClass("ghost", "sm", "min-h-11 text-white hover:bg-white/10 hover:text-white")} aria-label={t("common.close")}>
            <X className="size-5" aria-hidden />
          </button>
        </div>
      </div>
      <figure className="relative flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-2 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {/* A fresh element per photo: it fades in (not with reduced motion, see globals.css). */}
        <img key={photo.id} src={mediaUrl(photo.id, "display")} alt={photo.caption ?? ""} className="min-h-0 max-w-full flex-1 animate-[wall-in_700ms_ease-out] object-contain select-none" />
        {/* The next photo, loaded ahead so it shows at once. */}
        {next && next.id !== photo.id && <link rel="preload" as="image" href={mediaUrl(next.id, "display")} />}
        {(photo.caption || photo.guestName) && (
          <figcaption className="max-w-prose text-center text-[15px] leading-snug text-pretty [overflow-wrap:anywhere]">
            {photo.caption && <span dir="auto">{photo.caption}</span>}
            {photo.guestName && <span className="block text-sm text-white/60">{photo.guestName}</span>}
          </figcaption>
        )}
        {stills.length > 1 && (
          <>
            <button type="button" onClick={() => go(-1)} aria-label={t("common.previous")} className="absolute top-1/2 left-2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 hover:bg-white/20">
              <ChevronLeft className="size-5" aria-hidden />
            </button>
            <button type="button" onClick={() => go(1)} aria-label={t("common.next")} className="absolute top-1/2 right-2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-white/10 hover:bg-white/20">
              <ChevronRight className="size-5" aria-hidden />
            </button>
          </>
        )}
      </figure>
    </div>
  );
}
