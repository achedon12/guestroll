"use client";

import { Images } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo, useRef, useState } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { Button, useNotice } from "@/components/ui";
import { EmptyPanel } from "../EmptyPanel";
import type { Challenge } from "@/lib/challenges";
import { api, ApiError } from "@/lib/client/api";
import { SELECT_MAX } from "@/lib/constants";
import { errorText } from "@/lib/i18n/errors";
import type { PhotoDto } from "@/lib/photos";
import type { SpotDto } from "@/lib/spots";
import { ImportPhotos } from "./ImportPhotos";
import { ListError } from "./ListError";
import { ModerationGrid, type GridKey } from "./ModerationGrid";
import { ModerationToolbar } from "./ModerationToolbar";
import { ReviewBar } from "./ReviewBar";
import type { ReviewReason } from "@/lib/moderation/settings";
import type { CaptionChange } from "./ReviewCaption";
import { SelectionBar, type BulkAction } from "./SelectionBar";
import { matchesFilter, useAdminPhotos, type PhotoFilter } from "./useAdminPhotos";
import { EFFECT, usePhotoActions } from "./usePhotoActions";
import { useSelection } from "./useSelection";

// "To review": keep (the flags are dealt with), hide, keep the best of each group of duplicates.
const REVIEW_ACTIONS: readonly BulkAction[] = ["keep", "hide", "keepBest", "delete"];

// The review view loads on first use: most visits only select and act in bulk.
const ReviewLightbox = dynamic(() => import("./ReviewLightbox").then((m) => m.ReviewLightbox));

/** The contact sheet: filter, select (click, shift-click, keys), review one by one, act in bulk. */
/** `spots`: the event's places with their photos, hidden ones left out; `unplaced`: the photos sent from none. */
export function ModerationPanel({ eventId, pendingCount, challenges = [], spots = [], unplaced = 0, moments = [] }: { eventId: string; pendingCount: number; challenges?: Challenge[]; spots?: SpotDto[]; unplaced?: number; moments?: { id: string; label: string }[] }) {
  const t = useT();
  const locale = useLocale();
  const notice = useNotice();
  const [filter, setFilter] = useState<PhotoFilter>(pendingCount > 0 ? "pending" : "all");
  const [challengeId, setChallengeId] = useState("");
  const [spotId, setSpotId] = useState("");
  const [momentId, setMomentId] = useState("");
  // "To review": one reason, or all of them.
  const [reason, setReason] = useState<ReviewReason | "">("");
  const list = useAdminPhotos(eventId, filter, challengeId, spotId, filter === "toReview" ? reason : "", momentId);
  // The tile and the review name the place; filtered on one, it goes without saying.
  const places = useMemo(() => new Map(spotId ? [] : spots.map((s) => [s.id, s.label])), [spots, spotId]);
  const photos = list.items;
  const order = useMemo(() => photos.map((p) => p.id), [photos]);
  const selection = useSelection(order);
  const actions = usePhotoActions(eventId, filter, list);
  const [review, setReview] = useState<number | null>(null);
  // Stays mounted once opened, so closing it hands focus back to the photo.
  const [reviewed, setReviewed] = useState(false);
  const grid = useRef<HTMLUListElement>(null);
  // A video's poster is drawn by the guest's phone and can show anything: a
  // video is approved once watched, never on its poster alone.
  const [watched, setWatched] = useState<ReadonlySet<string>>(new Set());
  const [unwatched, setUnwatched] = useState(0);
  // Pending videos among ids selected beyond the loaded pages ("select all").
  const unloadedVideos = useRef<ReadonlySet<string>>(new Set());
  const total = (filter === "toReview" && reason ? list.reasons?.[reason] : list.counts?.[filter]) ?? photos.length;

  const changeFilter = (apply: () => void) => {
    selection.clear();
    setReview(null);
    apply();
  };

  const openReview = (index: number | null) => {
    setReview(index);
    if (index !== null) setReviewed(true);
    const photo = index === null ? undefined : photos[index];
    if (photo?.video) setWatched((w) => new Set(w).add(photo.id));
  };

  async function act(action: BulkAction, ids: string[]): Promise<boolean> {
    if (action === "approve") {
      const blind = new Set([...photos.filter((p) => p.video && p.status === "pending").map((p) => p.id), ...unloadedVideos.current].filter((id) => !watched.has(id)));
      setUnwatched(ids.filter((id) => blind.has(id)).length);
      ids = ids.filter((id) => !blind.has(id));
    } else setUnwatched(0);
    const ok = await actions.run(action, ids);
    if (ok) selection.clear();
    return ok;
  }

  async function selectAll() {
    if (selection.count > 0 && selection.count >= Math.min(total, photos.length)) return selection.clear();
    if (!list.hasMore) return selection.selectAll(order);
    try {
      const { ids, pendingVideos } = await list.allIds();
      unloadedVideos.current = new Set(pendingVideos);
      selection.selectAll(ids);
      if (ids.length < total) notice.show({ text: t("admin.moderation.selectedCapped", { n: ids.length.toLocaleString(locale), total: total.toLocaleString(locale) }) });
    } catch (error) {
      notice.error(errorText(t, error instanceof ApiError ? error.code : undefined));
    }
  }

  // A/H/F act on the selection only, so a stray key on a focused photo changes nothing;
  // Delete asks first, and may act on the focused photo alone.
  function onGridKey(key: GridKey, index: number) {
    if (key === "clear") return selection.clear();
    if (selection.count === 0 && key !== "delete") return;
    const ids = selection.count > 0 ? [...selection.selected] : [photos[index].id];
    const action: BulkAction = key === "favorite" ? (ids.every((id) => photos.find((p) => p.id === id)?.favorite) ? "unfavorite" : "favorite") : key;
    void act(action, ids);
  }

  // After an action in review, move on: the photo left the list (same index) or stayed (next one).
  async function reviewAction(action: BulkAction, photo: PhotoDto) {
    const at = review ?? 0;
    const stays = action !== "delete" && matchesFilter({ ...photo, ...EFFECT[action] }, filter);
    if (!(await act(action, [photo.id]))) return;
    setReview(stays ? at + 1 : at);
  }
  // Focus goes back to the sheet, on the photo that opened the review; if that one
  // left the filter, on the photo now in its place, never on the page itself.
  function closeReview() {
    const at = review ?? 0;
    setReview(null);
    requestAnimationFrame(() => {
      if (document.activeElement instanceof HTMLElement && document.activeElement.dataset.tile !== undefined) return;
      const tiles = grid.current?.querySelectorAll<HTMLElement>("[data-tile]");
      if (tiles?.length) tiles[Math.min(at, tiles.length - 1)].focus();
    });
  }
  /**
   * The hosts' hand on one caption, from the review: the photo stays where it
   * is, unless it leaves the filter ("Captions to approve" once it's dealt with).
   * A hide is undone from its notice, back to the state it had.
   */
  async function captionAction(change: CaptionChange, photo: PhotoDto, undoing = false): Promise<boolean> {
    try {
      // Showing a guest's words says which ones were read: changed since, they keep waiting.
      const body = "captionStatus" in change && change.captionStatus === "visible" ? { ...change, seen: photo.caption ?? "" } : change;
      const saved = await api<{ caption: string | null; captionStatus: PhotoDto["captionStatus"] | null }>(`/api/admin/events/${eventId}/photos/${photo.id}`, { method: "PATCH", body });
      const next = { caption: saved.caption ?? undefined, captionStatus: saved.captionStatus ?? undefined };
      list.mutate((items) => items.map((p) => (p.id === photo.id ? { ...p, ...next } : p)).filter((p) => p.id !== photo.id || matchesFilter(p, filter)));
      const done = undoing
        ? "restored"
        : "captionStatus" in change
          ? change.captionStatus === "hidden"
            ? "hidden"
            : photo.captionStatus === "pending"
              ? "approved"
              : "shown"
          : change.caption === null
            ? "removed"
            : "saved";
      const before = photo.captionStatus;
      const undo =
        !undoing && "captionStatus" in change && change.captionStatus === "hidden" && (before === "visible" || before === "pending")
          ? { label: t("admin.moderation.undo"), onClick: () => void captionAction({ captionStatus: before }, { ...photo, ...next }, true) }
          : undefined;
      notice.success(t(`admin.moderation.caption.done.${done}`), undo);
      void list.refreshCounts();
      return true;
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined;
      notice.error(errorText(t, code));
      // The guest's new words, to read before deciding.
      if (code === "caption_changed") list.reload();
      return false;
    }
  }

  // Past the last photo, the review is over.
  const reviewIndex = review !== null && review < photos.length ? review : null;

  return (
    <div className="space-y-4">
      <ModerationToolbar
        eventId={eventId}
        filter={filter}
        counts={list.counts}
        onFilter={(f) => changeFilter(() => setFilter(f))}
        challenges={challenges}
        challengeId={challengeId}
        onChallenge={(id) => changeFilter(() => setChallengeId(id))}
        spots={spots}
        unplaced={unplaced}
        placeCounts={list.places}
        spotId={spotId}
        onSpot={(id) => changeFilter(() => setSpotId(id))}
        moments={moments}
        momentCounts={list.moments}
        momentId={momentId}
        onMoment={(id) => changeFilter(() => setMomentId(id))}
      >
        <ImportPhotos eventId={eventId} onImported={list.reload} />
        {photos.length > 0 && (
          <Button size="sm" variant="ghost" onClick={selectAll} className="tabular-nums">
            {list.hasMore && total > SELECT_MAX
              ? t("admin.moderation.selectFirst", { n: SELECT_MAX.toLocaleString(locale) })
              : list.hasMore && total > photos.length
                ? t("admin.moderation.selectAllCount", { n: total.toLocaleString(locale) })
                : t("admin.moderation.selectAll")}
          </Button>
        )}
      </ModerationToolbar>

      {unwatched > 0 && (
        <p role="alert" className="text-sm font-medium text-danger">
          {t("admin.moderation.watchFirst", { n: unwatched })}
        </p>
      )}
      {filter === "toReview" && <ReviewBar eventId={eventId} reason={reason} onReason={(r) => changeFilter(() => setReason(r))} counts={list.reasons} onAnalysed={list.reload} />}

      {list.status === "error" ? (
        <ListError message={t("admin.moderation.loadFailed")} code={list.error} onRetry={list.reload} />
      ) : list.status === "ready" && photos.length === 0 ? (
        <EmptyPanel icon={Images}>
          {t(filter === "favorites" ? "admin.moderation.noFavorites" : filter === "loved" ? "admin.moderation.noLoved" : filter === "captions" ? "admin.moderation.noCaptions" : filter === "toReview" ? "admin.moderation.noToReview" : "admin.moderation.empty")}
        </EmptyPanel>
      ) : (
        <ModerationGrid
          ref={grid}
          photos={photos}
          selected={selection.selected}
          onToggle={(id, range) => (range ? selection.toggleRange(id) : selection.toggle(id))}
          places={places}
          onOpen={openReview}
          onPlay={openReview}
          onKey={onGridKey}
        />
      )}

      {list.status === "ready" && list.error && <ListError message={t("admin.moderation.loadMoreFailed")} code={list.error} onRetry={list.loadMore} />}
      {list.hasMore && !list.error && (
        <div className="flex flex-col items-center gap-2">
          <p className="text-sm text-ink-muted tabular-nums">{t("admin.moderation.showing", { n: photos.length, total })}</p>
          <Button variant="secondary" onClick={list.loadMore} loading={list.loadingMore}>
            {t("common.loadMore")}
          </Button>
        </div>
      )}

      {reviewed && <ReviewLightbox photos={photos} index={reviewIndex} total={total} places={places} busy={actions.busy} onIndex={openReview} onClose={closeReview} onAction={reviewAction} onCaption={captionAction} review={filter === "toReview"} />}

      <SelectionBar
        count={selection.count}
        busy={actions.busy}
        onAction={(action) => void act(action, [...selection.selected])}
        onClear={selection.clear}
        actions={filter === "toReview" ? REVIEW_ACTIONS : undefined}
      />
    </div>
  );
}
