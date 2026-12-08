"use client";

import { useCallback, useState } from "react";
import { api } from "@/lib/client/api";
import type { PhotoCounts, PhotoDto } from "@/lib/photos";
import { useCursorList, type Cursor } from "./useCursorList";

export type PhotoFilter = "all" | "visible" | "pending" | "hidden" | "favorites" | "loved" | "captions" | "blurry" | "duplicates";

type Page = { photos: PhotoDto[]; nextCursor: number | null; nextCursorId?: string | null; nextCursorLoves?: number | null; counts?: PhotoCounts };

/** The query string the admin photos API understands for a filter, shared by the list and the id listing. */
export function photoQuery(filter: PhotoFilter, challengeId: string, spotId: string): URLSearchParams {
  const query = new URLSearchParams();
  if (filter === "favorites") query.set("favorites", "1");
  else if (filter === "loved") query.set("loved", "1");
  else if (filter === "captions") query.set("captions", "pending");
  else if (filter === "blurry" || filter === "duplicates") query.set("flag", filter);
  else if (filter !== "all") query.set("status", filter);
  if (challengeId) query.set("challenge", challengeId);
  if (spotId) query.set("spot", spotId);
  return query;
}

/** Whether a photo still belongs in the list under `filter` after an action changed it. */
export function matchesFilter(photo: PhotoDto, filter: PhotoFilter): boolean {
  if (filter === "favorites") return !!photo.favorite;
  // Hidden, its hearts stop counting: it leaves "most loved".
  if (filter === "loved") return photo.status === "visible" && (photo.reactions ?? 0) > 0;
  if (filter === "captions") return photo.captionStatus === "pending";
  if (filter === "pending" || filter === "visible" || filter === "hidden") return photo.status === filter;
  return true;
}

/** Paginated admin photo list for one event and one set of filters, with the count behind each filter. */
export function useAdminPhotos(eventId: string, filter: PhotoFilter, challengeId = "", spotId = "") {
  const base = photoQuery(filter, challengeId, spotId).toString();
  // Counts depend on the challenge and place filters only, not on the status tab.
  const scope = photoQuery("all", challengeId, spotId).toString();
  const [counts, setCounts] = useState<PhotoCounts | null>(null);

  const load = useCallback(
    async (cursor: Cursor | null, signal: AbortSignal) => {
      const query = new URLSearchParams(base);
      if (cursor) {
        query.set("before", String(cursor.before));
        if (cursor.beforeId) query.set("beforeId", cursor.beforeId);
        if (cursor.loves != null) query.set("beforeLoves", String(cursor.loves));
      }
      const page = await api<Page>(`/api/admin/events/${eventId}/photos?${query}`, { signal });
      if (page.counts && !signal.aborted) setCounts(page.counts);
      return {
        items: page.photos,
        next: page.nextCursor === null ? null : { before: page.nextCursor, beforeId: page.nextCursorId ?? null, loves: page.nextCursorLoves ?? null },
      };
    },
    [eventId, base],
  );
  const list = useCursorList(load, `${eventId}?${base}`);

  /** After an action: one aggregate query, so every filter's count is right again. */
  const refreshCounts = useCallback(async () => {
    const query = new URLSearchParams(scope);
    query.set("counts", "1");
    // A failed refresh keeps the last counts: the list itself already shows the action.
    const data = await api<{ counts: PhotoCounts }>(`/api/admin/events/${eventId}/photos?${query}`).catch(() => null);
    if (data) setCounts(data.counts);
  }, [eventId, scope]);

  /** Every id under the current filters (not only the loaded pages), for "select all". */
  const allIds = useCallback(() => api<{ ids: string[]; pendingVideos: string[] }>(`/api/admin/events/${eventId}/photos?${base}&ids=1`), [eventId, base]);

  return { ...list, counts, refreshCounts, allIds };
}
