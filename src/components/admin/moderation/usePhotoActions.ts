"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { useConfirm, useNotice } from "@/components/ui";
import { BulkError, runBulk } from "@/lib/client/bulk";
import { errorText } from "@/lib/i18n/errors";
import { pluralSuffix } from "@/lib/i18n/plural";
import type { PhotoDto } from "@/lib/photos";
import type { BulkAction } from "./SelectionBar";
import { matchesFilter, type PhotoFilter } from "./useAdminPhotos";

/** What an action does to a photo, so the list can follow without reloading. */
export const EFFECT: Record<Exclude<BulkAction, "delete">, Partial<PhotoDto>> = {
  approve: { status: "visible" },
  hide: { status: "hidden" },
  favorite: { favorite: true },
  unfavorite: { favorite: false },
  // Out of "To review" (a photo set aside is shown too: see `withEffect`).
  keep: { review: undefined },
  // The whole group changes: the list is fetched again.
  keepBest: { review: undefined },
};

/**
 * The action's effect on a photo of the list. `captionsApproved`: the photos
 * whose caption the server approved along (it keeps one the guest changed
 * since the hosts saw it waiting).
 */
function withEffect(photo: PhotoDto, action: Exclude<BulkAction, "delete">, captionsApproved: ReadonlySet<string>): PhotoDto {
  const next = { ...photo, ...EFFECT[action] };
  if (action === "keep" && photo.review?.held && photo.status === "pending") next.status = "visible";
  return captionsApproved.has(photo.id) ? { ...next, captionStatus: "visible" } : next;
}

/** `{ [id]: caption }` of the waiting captions on screen, for an approval. */
function shownCaptions(items: readonly PhotoDto[], ids: readonly string[]): Record<string, string> {
  const wanted = new Set(ids);
  return Object.fromEntries(items.filter((p) => wanted.has(p.id) && p.captionStatus === "pending" && p.caption !== undefined).map((p) => [p.id, p.caption!]));
}

interface List {
  items: PhotoDto[];
  mutate: (change: (items: PhotoDto[]) => PhotoDto[]) => void;
  reload: () => void;
  refreshCounts: () => Promise<void>;
}

/**
 * Runs a moderation action over any number of photos (in chunks), confirms
 * deletes, reports the server's count, offers Undo where an inverse exists, and
 * updates the loaded list in place.
 */
export function usePhotoActions(eventId: string, filter: PhotoFilter, list: List) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const notice = useNotice();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  // What's loaded now: an Undo runs later, from an older render.
  const current = useRef(list.items);
  useEffect(() => {
    current.current = list.items;
  }, [list.items]);

  /** `undo` is this run's inverse, kept in its own notice: a later action can't change what it undoes. */
  async function apply(action: BulkAction, ids: string[], undoing = false, undo?: () => void): Promise<boolean> {
    setBusy(true);
    let done = ids;
    let ok = true;
    const captionsApproved = new Set<string>();
    let hidden = 0;
    try {
      // Approving takes along the waiting captions the hosts were shown, those words only.
      const seen = action === "approve" ? (chunk: readonly string[]) => ({ captions: shownCaptions(current.current, chunk) }) : undefined;
      const n = await runBulk(`/api/admin/events/${eventId}/photos`, action, ids, seen, (result) => {
        if (Array.isArray(result.captionsApproved)) for (const id of result.captionsApproved) if (typeof id === "string") captionsApproved.add(id);
        if (typeof result.hidden === "number") hidden += result.hidden;
      });
      // "Keep the best" says how many others went: the kept ones are the obvious part.
      const shown = action === "keepBest" ? hidden : n;
      notice.success(t(`admin.moderation.done.${action}${pluralSuffix(locale, shown)}`, { n: shown }), !undoing && undo ? { label: t("admin.moderation.undo"), onClick: undo } : undefined);
    } catch (error) {
      ok = false;
      const stopped = error instanceof BulkError ? error.done : 0;
      // Only the chunks the server accepted; `stopped` counts rows, not ids.
      done = error instanceof BulkError ? [...error.sent] : [];
      notice.error(t("admin.moderation.partial", { done: stopped, total: ids.length, error: errorText(t, error instanceof BulkError ? error.code : undefined) }));
    }
    const changed = new Set(done);
    // An undo can bring back photos the filter had dropped: then the list is fetched
    // again. Otherwise it changes in place, so an open review stays where it is.
    const loaded = new Set(current.current.map((p) => p.id));
    if ((undoing && !ids.every((id) => loaded.has(id))) || action === "keepBest") list.reload();
    else
      list.mutate((items) =>
        action === "delete"
          ? items.filter((p) => !changed.has(p.id))
          : items.map((p) => (changed.has(p.id) ? withEffect(p, action, captionsApproved) : p)).filter((p) => !changed.has(p.id) || matchesFilter(p, filter)),
      );
    setBusy(false);
    void list.refreshCounts();
    // The pending badge of the tab is rendered by the server.
    router.refresh();
    return ok;
  }

  /** Asks before a delete; returns whether the action went through. */
  async function run(action: BulkAction, ids: string[]): Promise<boolean> {
    if (ids.length === 0 || busy) return false;
    if (action === "delete") {
      const ok = await confirm({
        title: t("admin.moderation.deleteConfirm", { n: ids.length }),
        body: t("admin.confirm.irreversible"),
        confirmLabel: t(`admin.moderation.deleteButton${pluralSuffix(locale, ids.length)}`, { n: ids.length }),
        tone: "danger",
      });
      if (!ok) return false;
    }
    const before = new Map(list.items.map((p) => [p.id, p]));
    // Approving has no way back to "pending", and a delete is final.
    const inverse =
      action === "favorite" ? "unfavorite" : action === "unfavorite" ? "favorite" : action === "hide" && ids.every((id) => before.get(id)?.status === "visible") ? "approve" : null;
    return apply(action, ids, false, inverse ? () => void apply(inverse, ids, true) : undefined);
  }

  return { run, busy };
}
