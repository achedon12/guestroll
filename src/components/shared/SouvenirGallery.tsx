"use client";

import { Download, Play } from "lucide-react";
import { useState } from "react";
import { Lightbox } from "@/components/guest/Lightbox";
import { PhotoGrid } from "@/components/guest/PhotoGrid";
import { useT } from "@/components/I18nProvider";
import { Button, buttonClass, EmptyState } from "@/components/ui";
import type { PhotoDto } from "@/lib/photos";
import { Slideshow } from "./Slideshow";

interface SouvenirGalleryProps {
  token: string;
  photos: PhotoDto[];
  /** The hosts' few words, plain text. */
  message: string;
  allowDownload: boolean;
  /** The event shows hearts: their counts, read-only. */
  hearts: boolean;
}

/** The souvenir album behind its link: the hosts' best of, in their order, with a slideshow. */
export function SouvenirGallery({ token, photos, message, allowDownload, hearts }: SouvenirGalleryProps) {
  const t = useT();
  const [open, setOpen] = useState<number | null>(null);
  const [showing, setShowing] = useState(false);
  const stills = photos.some((p) => !p.video);

  return (
    <section aria-labelledby="souvenir-title" className="space-y-6">
      <div className="space-y-3">
        <h2 id="souvenir-title" className="font-display text-3xl tracking-tight">
          {t("souvenir.title")}
        </h2>
        {message && (
          <blockquote className="max-w-prose border-l-4 border-accent pl-4 text-[17px] leading-relaxed whitespace-pre-line text-pretty text-ink-soft [overflow-wrap:anywhere]">
            <span dir="auto">{message}</span>
          </blockquote>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-muted tabular-nums">{t("shared.photos", { n: photos.length })}</p>
        <div className="flex flex-wrap gap-2">
          {stills && (
            <Button size="sm" onClick={() => setShowing(true)}>
              <Play className="size-4" aria-hidden />
              {t("souvenir.slideshow")}
            </Button>
          )}
          {allowDownload && photos.length > 0 && (
            <a href={`/api/g/${token}/archive`} className={buttonClass("secondary", "sm")}>
              <Download className="size-4" aria-hidden />
              {t("shared.downloadAll")}
            </a>
          )}
        </div>
      </div>
      {photos.length === 0 ? (
        <EmptyState>{t("souvenir.empty")}</EmptyState>
      ) : (
        <PhotoGrid photos={photos} onOpen={setOpen} showHearts={hearts} className="sm:grid-cols-4 lg:grid-cols-5" />
      )}
      {open !== null && <Lightbox photos={photos} index={open} onIndex={setOpen} canDownload={() => allowDownload} showHearts={hearts} />}
      {showing && <Slideshow photos={photos} onClose={() => setShowing(false)} />}
    </section>
  );
}
