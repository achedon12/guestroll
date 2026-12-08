"use client";

/* eslint-disable @next/next/no-img-element -- a local object URL or an auth-checked route */
import { Film } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { Button, cn, Dialog, Textarea } from "@/components/ui";
import { CAPTION_MAX, captionLength, normalizeCaption } from "@/lib/caption";
import { formatNumber } from "@/lib/format";
import { errorText } from "@/lib/i18n/errors";
import { pluralSuffix } from "@/lib/i18n/plural";

interface CaptionDialogProps {
  open: boolean;
  /** The photo it's for: an object URL or a media URL; empty for a video without its poster yet. */
  preview: string;
  initial: string;
  /** The hosts approve captions first (pre-moderation): said under the field. */
  reviewed: boolean;
  /** Resolves with an API error code, or null once saved. `null` caption: removed. */
  onSave: (caption: string | null) => Promise<string | null>;
  onClose: () => void;
}

// The count is said once the guest pauses, not at every key.
const ANNOUNCE_AFTER_MS = 800;

/**
 * The guest's caption on one photo: a labelled field, the count of characters
 * left (as the server counts them: emoji count as one), said politely when
 * typing stops. Enter saves: a caption is one line.
 */
export function CaptionDialog({ open, preview, initial, reviewed, onSave, onClose }: CaptionDialogProps) {
  const t = useT();
  const locale = useLocale();
  const hintId = useId();
  const [text, setText] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [prevOpen, setPrevOpen] = useState(open);
  // A new photo opens the dialog with its own caption.
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setText(initial);
      setError(null);
      setSaid("");
    }
  }

  const caption = normalizeCaption(text);
  const left = CAPTION_MAX - captionLength(caption ?? "");
  const over = left < 0;
  const countText = over
    ? t(`guest.caption.over${pluralSuffix(locale, -left)}`, { n: formatNumber(-left, locale) })
    : t(`guest.caption.left${pluralSuffix(locale, left)}`, { n: formatNumber(left, locale) });

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => setSaid(countText), ANNOUNCE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [open, countText]);

  async function save(value: string | null) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const failed = await onSave(value);
    setBusy(false);
    if (failed) setError(errorText(t, failed));
    else onClose();
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!over) void save(caption);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t(initial ? "guest.caption.edit" : "guest.caption.add")}
      footer={
        <>
          {initial && (
            <Button variant="ghost" onClick={() => void save(null)} disabled={busy} className="mr-auto min-h-11">
              {t("guest.caption.remove")}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose} disabled={busy} className="min-h-11">
            {t("common.cancel")}
          </Button>
          <Button type="submit" form={`${hintId}-form`} loading={busy} disabled={over} className="min-h-11">
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id={`${hintId}-form`} onSubmit={submit} className="space-y-3">
        <div className="flex items-start gap-3">
          {preview ? (
            <img src={preview} alt="" className="print size-16 shrink-0 object-cover" />
          ) : (
            <span className="grid size-16 shrink-0 place-items-center bg-ink text-canvas">
              <Film className="size-6" aria-hidden />
            </span>
          )}
          <div className="min-w-0 flex-1 space-y-1.5">
            <label htmlFor={`${hintId}-field`} className="block text-sm font-medium text-ink">
              {t("guest.caption.label")}
            </label>
            <Textarea
              id={`${hintId}-field`}
              value={text}
              rows={3}
              autoFocus
              dir="auto"
              enterKeyHint="done"
              placeholder={t("guest.caption.placeholder")}
              aria-describedby={`${hintId}-hint ${hintId}-count`}
              aria-invalid={over || undefined}
              onChange={(e) => {
                setText(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (!over) void save(caption);
                }
              }}
              className="min-h-20"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs">
          <p id={`${hintId}-hint`} className="text-ink-muted">
            {t(reviewed ? "guest.caption.hintReviewed" : "guest.caption.hint")}
          </p>
          <p id={`${hintId}-count`} className={cn("tabular-nums", over ? "font-medium text-danger" : "text-ink-muted")}>
            {countText}
          </p>
        </div>
        {/* Said after a pause in typing; the visible count is read with the field. */}
        <p role="status" className="sr-only">
          {said}
        </p>
        {error && (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
