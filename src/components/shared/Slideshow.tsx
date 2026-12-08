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

/** Over any photo, light or dark: white on a dark disc, with a light ring. */
const arrow = "absolute top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-black/70 text-white ring-1 ring-white/50 hover:bg-black/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

/**
 * The souvenir album as a slideshow, full screen: one photo after the other,
 * with its caption, every five seconds. Space pauses, the arrows move, Escape
 * closes. Videos stay in the album: a slideshow is for stills. A native modal
 * `<dialog>`: the page behind is inert, so Tab stays inside.
 */
export function Slideshow({ photos, onClose }: { photos: PhotoDto[]; onClose: () => void }) {
  const t = useT();
  const stills = photos.filter((p) => !p.video);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const photo = stills[index];
  const count = stills.length;
  const go = useCallback((delta: number) => setIndex((i) => (i + delta + count) % count), [count]);

  useEffect(() => {
    // Focus inside the dialog, and back on the button that opened it when it closes.
    const opener = document.activeElement as HTMLElement | null;
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    close.current?.focus();
    return () => {
      if (node?.open) node.close();
      opener?.focus();
    };
  }, []);

  useEffect(() => {
    if (!playing || count < 2) return;
    const timer = setTimeout(() => go(1), SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [playing, index, go, count]);

  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Tab") {
      // The page behind is inert, but past the last button the browser would
      // take focus to its own toolbar: round the dialog's buttons instead.
      const buttons = [...(dialog.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [])];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const to = e.shiftKey ? (at <= 0 ? buttons.length - 1 : at - 1) : at === buttons.length - 1 ? 0 : at + 1;
      if (buttons.length > 0 && (at === -1 || to !== at + (e.shiftKey ? -1 : 1))) {
        e.preventDefault();
        buttons[at === -1 ? 0 : to].focus();
      }
    } else if (e.key === "ArrowRight") go(1);
    else if (e.key === "ArrowLeft") go(-1);
    else if (e.key === " " && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      setPlaying((p) => !p);
    }
  }

  if (!photo) return null;
  const next = stills[(index + 1) % stills.length];
  const alt = photo.guestName
    ? t("souvenir.slideAlt", { n: index + 1, total: count, name: photo.guestName })
    : t("souvenir.slideAltAnonymous", { n: index + 1, total: count });
  return (
    <dialog
      ref={dialog}
      aria-label={t("souvenir.slideshow")}
      onKeyDown={onKey}
      // Escape: the dialog's own cancel, closed by the parent so it unmounts.
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-black p-0 text-white open:flex open:flex-col backdrop:bg-black"
    >
      <div className="flex items-center justify-between gap-3 p-3">
        <p className="text-sm text-white/80 tabular-nums" aria-live="polite">
          {t("souvenir.slideOf", { n: index + 1, total: count })}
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
        <img key={photo.id} src={mediaUrl(photo.id, "display")} alt={alt} className="min-h-0 max-w-full flex-1 animate-[wall-in_700ms_ease-out] object-contain select-none" />
        {/* The next photo, loaded ahead so it shows at once. */}
        {next && next.id !== photo.id && <link rel="preload" as="image" href={mediaUrl(next.id, "display")} />}
        {(photo.caption || photo.guestName) && (
          <figcaption className="max-w-prose text-center text-[15px] leading-snug text-pretty [overflow-wrap:anywhere]">
            {photo.caption && <span dir="auto">{photo.caption}</span>}
            {photo.guestName && <span className="block text-sm text-white/70">{photo.guestName}</span>}
          </figcaption>
        )}
        {count > 1 && (
          <>
            <button type="button" onClick={() => go(-1)} aria-label={t("common.previous")} className={`${arrow} left-2`}>
              <ChevronLeft className="size-5 rtl:rotate-180" aria-hidden />
            </button>
            <button type="button" onClick={() => go(1)} aria-label={t("common.next")} className={`${arrow} right-2`}>
              <ChevronRight className="size-5 rtl:rotate-180" aria-hidden />
            </button>
          </>
        )}
      </figure>
    </dialog>
  );
}
