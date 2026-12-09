"use client";

import { useCallback, useState } from "react";
import { api } from "@/lib/client/api";
import type { PhotoCounts, PhotoDto } from "@/lib/photos";
import { useCursorList, type Cursor } from "./useCursorList";

export type PhotoFilter = "all" | "visible" | "pending" | "hidden" | "favorites" | "loved" | "captions" | "blurry" | "duplicates";

/** `places`: place id (or `none`) → photos under the other filters, the counts of the place filter. */
type Page = { photos: PhotoDto[]; nextCursor: number | null; nextCursorId?: string | null; nextCursorLoves?: number | null; counts?: PhotoCounts; places?: Record<string, number>; moments?: Record<string, number> };

/** The query string the admin photos API understands for a filter, shared by the list and the id listing. */
export function photoQuery(filter: PhotoFilter, challengeId: string, spotId: string, momentId = ""): URLSearchParams {
  const query = new URLSearchParams();
  if (filter === "favorites") query.set("favorites", "1");
  else if (filter === "loved") query.set("loved", "1");
  else if (filter === "captions") query.set("captions", "pending");
  else if (filter === "blurry" || filter === "duplicates") query.set("flag", filter);
  else if (filter !== "all") query.set("status", filter);
  if (challengeId) query.set("challenge", challengeId);
  if (spotId) query.set("spot", spotId);
  if (momentId) query.set("moment", momentId);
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
export function useAdminPhotos(eventId: string, filter: PhotoFilter, challengeId = "", spotId = "", momentId = "") {
  const base = photoQuery(filter, challengeId, spotId, momentId).toString();
  // The tabs' counts depend on the challenge and place filters only; the places' on the status tab too.
  const [counts, setCounts] = useState<PhotoCounts | null>(null);
  const [places, setPlaces] = useState<Record<string, number> | null>(null);
  const [moments, setMoments] = useState<Record<string, number> | null>(null);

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
      if (page.places && !signal.aborted) setPlaces(page.places);
      if (page.moments && !signal.aborted) setMoments(page.moments);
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
    const query = new URLSearchParams(base);
    query.set("counts", "1");
    // A failed refresh keeps the last counts: the list itself already shows the action.
    const data = await api<{ counts: PhotoCounts; places?: Record<string, number>; moments?: Record<string, number> }>(`/api/admin/events/${eventId}/photos?${query}`).catch(() => null);
    if (data) {
      setCounts(data.counts);
      if (data.places) setPlaces(data.places);
      if (data.moments) setMoments(data.moments);
    }
  }, [eventId, base]);

  /** Every id under the current filters (not only the loaded pages), for "select all". */
  const allIds = useCallback(() => api<{ ids: string[]; pendingVideos: string[] }>(`/api/admin/events/${eventId}/photos?${base}&ids=1`), [eventId, base]);

  return { ...list, counts, places, moments, refreshCounts, allIds };
}
