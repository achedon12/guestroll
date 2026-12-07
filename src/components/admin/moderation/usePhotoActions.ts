"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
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
};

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
  const lastUndo = useRef<(() => void) | null>(null);

  async function apply(action: BulkAction, ids: string[], undoing = false): Promise<boolean> {
    setBusy(true);
    let done = ids;
    let ok = true;
    try {
      const n = await runBulk(`/api/admin/events/${eventId}/photos`, action, ids);
      const undo = !undoing && action !== "approve" && action !== "delete" ? { label: t("admin.moderation.undo"), onClick: () => lastUndo.current?.() } : undefined;
      notice.success(t(`admin.moderation.done.${action}${pluralSuffix(locale, n)}`, { n }), undo);
    } catch (error) {
      ok = false;
      const stopped = error instanceof BulkError ? error.done : 0;
      // Chunks run in order: the first `stopped` ids went through.
      done = ids.slice(0, stopped);
      notice.error(t("admin.moderation.partial", { done: stopped, total: ids.length, error: errorText(t, error instanceof BulkError ? error.code : undefined) }));
    }
    const changed = new Set(done);
    // An undo can bring back photos the filter had dropped: fetch the list again.
    if (undoing) list.reload();
    else
      list.mutate((items) =>
        action === "delete"
          ? items.filter((p) => !changed.has(p.id))
          : items.map((p) => (changed.has(p.id) ? { ...p, ...EFFECT[action] } : p)).filter((p) => !changed.has(p.id) || matchesFilter(p, filter)),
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
    const ok = await apply(action, ids);
    // Approving has no way back to "pending", and a delete is final.
    const inverse =
      action === "favorite" ? "unfavorite" : action === "unfavorite" ? "favorite" : action === "hide" && ids.every((id) => before.get(id)?.status === "visible") ? "approve" : null;
    lastUndo.current = inverse ? () => void apply(inverse, ids, true) : null;
    return ok;
  }

  return { run, busy };
}
