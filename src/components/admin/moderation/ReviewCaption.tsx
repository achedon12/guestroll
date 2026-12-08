"use client";

import { Check, Eye, EyeOff, MessageSquareText, Pencil, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { Badge, Button, cn, Textarea, useConfirm } from "@/components/ui";
import { CAPTION_MAX, captionLength, normalizeCaption } from "@/lib/caption";
import { formatNumber } from "@/lib/format";
import type { PhotoDto } from "@/lib/photos";

/** What the hosts do to a caption, as the admin route takes it (`pending`: an undo, back to waiting). */
export type CaptionChange = { caption: string | null } | { captionStatus: "visible" | "hidden" | "pending" };

interface ReviewCaptionProps {
  photo: PhotoDto;
  busy: boolean;
  /** Resolves once the server answered: true when it took the change. */
  onChange: (change: CaptionChange) => Promise<boolean>;
}

/**
 * The guest's caption in the review, under the photo, with the hosts' hand on
 * it: approve it, hide it (`c`, the fast way out for a rude one, undone from
 * its notice), write their own, or remove it for good (asked first). The photo
 * itself is untouched.
 */
export function ReviewCaption({ photo, busy, onChange }: ReviewCaptionProps) {
  const t = useT();
  const locale = useLocale();
  const id = useId();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  // Another photo: whatever was being typed was for the previous one.
  const [shown, setShown] = useState(photo.id);
  if (shown !== photo.id) {
    setShown(photo.id);
    setEditing(false);
  }

  const caption = photo.caption;
  const removed = caption === undefined && photo.captionStatus === "hidden";
  const hideable = caption !== undefined && photo.captionStatus !== "hidden";
  const left = CAPTION_MAX - captionLength(normalizeCaption(text) ?? "");

  // `c` hides it, as `a` and `h` act on the photo: one key, and one Undo away. Typing in the field is typing.
  useEffect(() => {
    if (!hideable || editing) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "c" || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented || busy) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (document.querySelectorAll("dialog[open]").length > 1) return;
      e.preventDefault();
      void onChange({ captionStatus: "hidden" });
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [hideable, editing, busy, onChange]);

  async function remove() {
    const ok = await confirm({
      title: t("admin.moderation.caption.removeConfirm"),
      body: t("admin.moderation.caption.removeBody"),
      confirmLabel: t("admin.moderation.caption.remove"),
      tone: "danger",
    });
    if (ok) await onChange({ caption: null });
  }

  async function save() {
    if (left < 0) return;
    if (await onChange({ caption: normalizeCaption(text) })) setEditing(false);
  }

  if (editing) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="space-y-2 rounded-md bg-sunken p-3"
      >
        <label htmlFor={`${id}-field`} className="block text-sm font-medium text-ink">
          {t("admin.moderation.caption.label")}
        </label>
        <Textarea
          id={`${id}-field`}
          value={text}
          rows={2}
          autoFocus
          dir="auto"
          aria-describedby={`${id}-count`}
          aria-invalid={left < 0 || undefined}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void save();
            }
            // Escape leaves the field, not the review.
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setEditing(false);
            }
          }}
          className="min-h-16"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span id={`${id}-count`} className={cn("text-xs tabular-nums", left < 0 ? "font-medium text-danger" : "text-ink-muted")}>
            {t("admin.moderation.caption.left", { n: formatNumber(left, locale) })}
          </span>
          <span className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
              {t("common.cancel")}
            </Button>
            <Button size="sm" type="submit" disabled={busy || left < 0}>
              {t("common.save")}
            </Button>
          </span>
        </div>
      </form>
    );
  }

  const edit = () => {
    setText(caption ?? "");
    setEditing(true);
  };

  return (
    <section aria-labelledby={`${id}-title`} className="space-y-2 rounded-md bg-sunken p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`${id}-title`} className="flex items-center gap-1.5 text-sm font-medium text-ink">
          <MessageSquareText className="size-4" aria-hidden />
          {t("admin.moderation.caption.label")}
        </h3>
        {caption !== undefined && photo.captionStatus && (
          <Badge tone={photo.captionStatus === "visible" ? "ok" : photo.captionStatus === "hidden" ? "danger" : "neutral"}>{t(`admin.moderation.tile.${photo.captionStatus}`)}</Badge>
        )}
      </div>
      {caption !== undefined ? (
        <p dir="auto" className="text-[15px] text-pretty text-ink [overflow-wrap:anywhere]">
          {caption}
        </p>
      ) : (
        <p className="text-sm text-ink-muted">{t(removed ? "admin.moderation.caption.removed" : "admin.moderation.caption.none")}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {photo.captionStatus === "pending" && caption !== undefined && (
          <Button size="sm" onClick={() => void onChange({ captionStatus: "visible" })} disabled={busy}>
            <Check className="size-4" aria-hidden />
            {t("admin.moderation.caption.approve")}
          </Button>
        )}
        {hideable && (
          <Button size="sm" variant="secondary" onClick={() => void onChange({ captionStatus: "hidden" })} disabled={busy} aria-keyshortcuts="c">
            <EyeOff className="size-4" aria-hidden />
            {t("admin.moderation.caption.hide")}
          </Button>
        )}
        {caption !== undefined && photo.captionStatus === "hidden" && (
          <Button size="sm" variant="secondary" onClick={() => void onChange({ captionStatus: "visible" })} disabled={busy}>
            <Eye className="size-4" aria-hidden />
            {t("admin.moderation.caption.show")}
          </Button>
        )}
        <Button size="sm" variant="secondary" onClick={edit} disabled={busy}>
          <Pencil className="size-4" aria-hidden />
          {t(caption !== undefined ? "admin.moderation.caption.edit" : "admin.moderation.caption.add")}
        </Button>
        {caption !== undefined && (
          <Button size="sm" variant="danger" onClick={() => void remove()} disabled={busy}>
            <X className="size-4" aria-hidden />
            {t("admin.moderation.caption.remove")}
          </Button>
        )}
      </div>
    </section>
  );
}
