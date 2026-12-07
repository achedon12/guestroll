"use client";

import { Download } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { Lightbox } from "@/components/guest/Lightbox";
import { PhotoGrid } from "@/components/guest/PhotoGrid";
import { useLocale, useT } from "@/components/I18nProvider";
import { Button, buttonClass, EmptyState, SegmentedControl, Select, useConfirm, useNotice } from "@/components/ui";
import type { Challenge } from "@/lib/challenges";
import { BulkError, runBulk } from "@/lib/client/bulk";
import { errorText } from "@/lib/i18n/errors";
import { pluralSuffix } from "@/lib/i18n/plural";
import type { PhotoDto } from "@/lib/photos";
import { ImportPhotos } from "./ImportPhotos";
import { ListError } from "./ListError";
import { SelectionBar, type BulkAction } from "./SelectionBar";
import { matchesFilter, useAdminPhotos, type PhotoFilter } from "./useAdminPhotos";
import { useSelection } from "./useSelection";

const FILTERS: PhotoFilter[] = ["all", "pending", "visible", "hidden", "favorites", "blurry", "duplicates"];

/** What an action does to a photo, so the list can follow without reloading. */
const EFFECT: Record<Exclude<BulkAction, "delete">, Partial<PhotoDto>> = {
  approve: { status: "visible" },
  hide: { status: "hidden" },
  favorite: { favorite: true },
  unfavorite: { favorite: false },
};

/** The contact sheet: filter, select, then approve, hide or delete in bulk. */
export function ModerationPanel({ eventId, pendingCount, challenges = [], spots = [] }: { eventId: string; pendingCount: number; challenges?: Challenge[]; spots?: { id: string; label: string }[] }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [filter, setFilter] = useState<PhotoFilter>(pendingCount > 0 ? "pending" : "all");
  const [challengeId, setChallengeId] = useState("");
  const [spotId, setSpotId] = useState("");
  const list = useAdminPhotos(eventId, filter, challengeId, spotId);
  const photos = list.items;
  const order = useMemo(() => photos.map((p) => p.id), [photos]);
  const selection = useSelection(order);
  const [busy, setBusy] = useState(false);
  const notice = useNotice();
  const confirm = useConfirm();
  const lastUndo = useRef<(() => void) | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  // A video's poster is drawn by the guest's phone and can show anything: a
  // video is approved once watched, never on its poster alone.
  const [watched, setWatched] = useState<ReadonlySet<string>>(new Set());
  const [unwatched, setUnwatched] = useState(0);

  const play = (index: number | null) => {
    setPlaying(index);
    const photo = index === null ? undefined : photos[index];
    if (photo?.video) setWatched((w) => new Set(w).add(photo.id));
  };

  const changeFilter = (apply: () => void) => {
    selection.clear();
    apply();
  };

  async function act(action: BulkAction) {
    let ids = [...selection.selected];
    if (action === "approve") {
      const blind = new Set(photos.filter((p) => p.video && p.status === "pending" && !watched.has(p.id)).map((p) => p.id));
      setUnwatched(ids.filter((id) => blind.has(id)).length);
      ids = ids.filter((id) => !blind.has(id));
      if (ids.length === 0) return;
    } else setUnwatched(0);
    if (
      action === "delete" &&
      !(await confirm({
        title: t("admin.moderation.deleteConfirm", { n: ids.length }),
        body: t("admin.confirm.irreversible"),
        confirmLabel: t(`admin.moderation.deleteButton${pluralSuffix(locale, ids.length)}`, { n: ids.length }),
        tone: "danger",
      }))
    )
      return;
    const before = new Map(photos.map((p) => [p.id, p]));
    await apply(action, ids);
    // Undo only where an inverse exists: hiding visible photos, and favorites. Approving
    // has no way back to "pending", and a delete is final.
    const inverse =
      action === "favorite" ? "unfavorite" : action === "unfavorite" ? "favorite" : action === "hide" && ids.every((id) => before.get(id)?.status === "visible") ? "approve" : null;
    lastUndo.current = inverse ? () => void apply(inverse, ids, true) : null;
  }

  async function apply(action: BulkAction, ids: string[], undoing = false) {
    setBusy(true);
    let done = ids;
    try {
      const n = await runBulk(`/api/admin/events/${eventId}/photos`, action, ids);
      const undo = !undoing && action !== "approve" && action !== "delete" ? { label: t("admin.moderation.undo"), onClick: () => lastUndo.current?.() } : undefined;
      notice.success(t(`admin.moderation.done.${action}${pluralSuffix(locale, n)}`, { n }), undo);
    } catch (error) {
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
    selection.clear();
    setBusy(false);
    // The pending count in the tab is rendered by the server.
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl composite role="tabs" name={t("admin.tabs.photos")} value={filter} options={FILTERS} label={(f) => t(`admin.moderation.${f}`)} onChange={(f) => changeFilter(() => setFilter(f))} />
        <div className="flex flex-wrap items-center gap-2">
          {challenges.length > 0 && (
            <Select aria-label={t("admin.challenges.filter")} value={challengeId} onChange={(e) => changeFilter(() => setChallengeId(e.target.value))} className="h-8 w-auto max-w-56 py-1 text-sm">
              <option value="">{t("admin.challenges.allChallenges")}</option>
              {challenges.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
          )}
          {spots.length > 0 && (
            <Select aria-label={t("admin.spots.filter")} value={spotId} onChange={(e) => changeFilter(() => setSpotId(e.target.value))} className="h-8 w-auto max-w-56 py-1 text-sm">
              <option value="">{t("admin.spots.allSpots")}</option>
              {spots.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </Select>
          )}
          <ImportPhotos eventId={eventId} onImported={list.reload} />
          {photos.length > 0 && (
            <Button size="sm" variant="ghost" onClick={() => (selection.count === photos.length ? selection.clear() : selection.selectAll(order))}>
              {t("admin.moderation.selectAll")}
            </Button>
          )}
          <a href={`/api/admin/events/${eventId}/archive${filter === "favorites" && photos.length > 0 ? "?favorites=1" : ""}`} className={buttonClass("secondary", "sm")}>
            <Download className="size-4" aria-hidden />
            {t(filter === "favorites" && photos.length > 0 ? "admin.moderation.downloadFavorites" : "admin.moderation.downloadZip")}
          </a>
        </div>
      </div>

      {unwatched > 0 && (
        <p role="alert" className="text-sm font-medium text-danger">
          {t("admin.moderation.watchFirst", { n: unwatched })}
        </p>
      )}

      {(filter === "blurry" || filter === "duplicates") && <p className="text-sm text-ink-muted">{t("admin.moderation.flagHint")}</p>}

      {list.status === "error" ? (
        <ListError message={t("admin.moderation.loadFailed")} code={list.error} onRetry={list.reload} />
      ) : list.status === "ready" && photos.length === 0 ? (
        <EmptyState className="py-16">
          {t(filter === "favorites" ? "admin.moderation.noFavorites" : filter === "blurry" ? "admin.moderation.noBlurry" : filter === "duplicates" ? "admin.moderation.noDuplicates" : "admin.moderation.empty")}
        </EmptyState>
      ) : (
        <PhotoGrid photos={photos} selected={selection.selected} onToggle={selection.toggle} onPlay={play} variant="sheet" />
      )}

      {list.status === "ready" && list.error && <ListError message={t("admin.moderation.loadMoreFailed")} code={list.error} onRetry={list.loadMore} />}
      {list.hasMore && !list.error && (
        <div className="flex justify-center">
          <Button variant="secondary" onClick={list.loadMore} loading={list.loadingMore}>
            {t("common.loadMore")}
          </Button>
        </div>
      )}

      {playing !== null && <Lightbox photos={photos} index={playing} onIndex={play} canDownload={() => true} />}

      <SelectionBar count={selection.count} busy={busy} onAction={act} onClear={selection.clear} />
    </div>
  );
}
