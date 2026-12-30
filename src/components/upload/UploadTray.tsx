"use client";

/* eslint-disable @next/next/no-img-element -- local object URLs, next/image can't optimise them */
import { Check, Film, MessageSquareText, RotateCcw, X } from "lucide-react";
import { useT } from "@/components/I18nProvider";
import { errorText } from "@/lib/i18n/errors";
import { isHeld } from "./uploadFailure";
import type { UploadItem } from "./useUploadQueue";

interface UploadTrayProps {
  items: UploadItem[];
  onRetry: (id: string) => void;
  onDismiss: (id: string) => void;
  /** While the event takes captions: a tap on a print writes its caption. */
  onCaption?: (item: UploadItem) => void;
}

/** What the print's caption is now: the photo's on the server once sent, the guest's draft before. */
export const trayCaption = (item: UploadItem): string => (item.status === "done" ? (item.photo?.caption ?? "") : (item.caption ?? ""));

/** Prints sliding out of the camera, one per photo in the queue. */
export function UploadTray({ items, onRetry, onDismiss, onCaption }: UploadTrayProps) {
  const t = useT();
  if (items.length === 0) return null;
  const active = items.filter((i) => i.status !== "done" && i.status !== "error").length;
  const failed = items.find((i) => i.status === "error");
  const captionFailed = items.find((i) => i.captionError);
  // A print can take a caption until it's refused, and as long as the server lets the guest change it.
  const captionable = (item: UploadItem) => onCaption !== undefined && item.status !== "error" && (item.status !== "done" || item.photo?.captionEditable === true);

  return (
    <section aria-live="polite" className="space-y-2">
      <ul role="list" className="flex gap-3 overflow-x-auto px-1 pt-1 pb-2">
        {items.slice(0, 12).map((item) => {
          const caption = trayCaption(item);
          const picture = item.preview ? (
            <img src={item.preview} alt="" className="aspect-square w-full object-cover" />
          ) : (
            <span className="grid aspect-square w-full place-items-center bg-ink text-canvas">
              <Film className="size-6" aria-hidden />
            </span>
          );
          return (
            <li key={item.id} className="print relative w-20 shrink-0 animate-[print-in_420ms_cubic-bezier(.2,.8,.2,1)]">
              {captionable(item) ? (
                <button
                  type="button"
                  onClick={() => onCaption!(item)}
                  aria-label={caption ? t("guest.caption.editFor", { caption }) : t("guest.caption.addFor")}
                  className="block w-full focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ink"
                >
                  {picture}
                </button>
              ) : (
                picture
              )}
              {item.video && item.preview && (
                <span className="pointer-events-none absolute top-1.5 left-1.5 grid size-5 place-items-center rounded-full bg-ink/80 text-canvas">
                  <Film className="size-3" aria-hidden />
                </span>
              )}
              {caption && (
                <span className="pointer-events-none absolute top-1.5 right-1.5 grid size-5 place-items-center rounded-full bg-ink/80 text-canvas" aria-hidden>
                  <MessageSquareText className="size-3" />
                </span>
              )}
              {item.status === "done" ? (
                <span className="pointer-events-none absolute right-1 bottom-1 grid size-5 place-items-center rounded-full bg-ok text-white" title={t("guest.uploaded")}>
                  <Check className="size-3.5" role="img" aria-label={t("guest.uploaded")} />
                </span>
              ) : item.status === "error" ? (
                <span className="absolute inset-1.5 flex items-center justify-center gap-1 bg-white/85">
                  <button type="button" onClick={() => onRetry(item.id)} aria-label={t("common.retry")} className="grid size-8 place-items-center rounded-md bg-ink text-white">
                    <RotateCcw className="size-4" />
                  </button>
                  <button type="button" onClick={() => onDismiss(item.id)} aria-label={t("common.close")} className="grid size-8 place-items-center rounded-md bg-surface ring-1 ring-line-2">
                    <X className="size-4" />
                  </button>
                </span>
              ) : (
                <span className="pointer-events-none absolute inset-x-1.5 bottom-1.5 h-1 bg-white/70">
                  <span className="block h-full bg-ink transition-[width]" style={{ width: `${Math.max(Math.round(item.progress * 100), 4)}%` }} />
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {active > 0 && <p className="text-sm text-ink-muted">{t(items.some((i) => i.resumed && i.status !== "done" && i.status !== "error") ? "guest.resumed" : "guest.uploading", { n: active })}</p>}
      {onCaption && items.some(captionable) && <p className="text-sm text-ink-muted">{t("guest.caption.trayHint")}</p>}
      {failed && (
        <p role="alert" className="text-sm font-medium text-danger">
          {errorText(t, failed.error)}
        </p>
      )}
      {failed && isHeld(failed.error) && <p className="text-sm text-ink-muted">{t(failed.error === "quota_reached" ? "guest.heldQuota" : "guest.heldClosed")}</p>}
      {captionFailed && !failed && (
        <p role="alert" className="text-sm font-medium text-danger">
          {t("guest.caption.notSaved")}
        </p>
      )}
    </section>
  );
}
