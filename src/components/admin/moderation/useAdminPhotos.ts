"use client";

import { useCallback } from "react";
import { api } from "@/lib/client/api";
import type { PhotoDto } from "@/lib/photos";
import { useCursorList, type Cursor } from "./useCursorList";

export type PhotoFilter = "all" | "visible" | "pending" | "hidden" | "favorites" | "blurry" | "duplicates";

type Page = { photos: PhotoDto[]; nextCursor: number | null; nextCursorId?: string | null };

/** The query string the admin photos API understands for a filter, shared by the list and the id listing. */
export function photoQuery(filter: PhotoFilter, challengeId: string, spotId: string): URLSearchParams {
  const query = new URLSearchParams();
  if (filter === "favorites") query.set("favorites", "1");
  else if (filter === "blurry" || filter === "duplicates") query.set("flag", filter);
  else if (filter !== "all") query.set("status", filter);
  if (challengeId) query.set("challenge", challengeId);
  if (spotId) query.set("spot", spotId);
  return query;
}

/** Whether a photo still belongs in the list under `filter` after an action changed it. */
export function matchesFilter(photo: PhotoDto, filter: PhotoFilter): boolean {
  if (filter === "favorites") return !!photo.favorite;
  if (filter === "pending" || filter === "visible" || filter === "hidden") return photo.status === filter;
  return true;
}

/** Paginated admin photo list for one event and one set of filters. */
export function useAdminPhotos(eventId: string, filter: PhotoFilter, challengeId = "", spotId = "") {
  const base = photoQuery(filter, challengeId, spotId).toString();
  const load = useCallback(
    async (cursor: Cursor | null, signal: AbortSignal) => {
      const query = new URLSearchParams(base);
      if (cursor) {
        query.set("before", String(cursor.before));
        if (cursor.beforeId) query.set("beforeId", cursor.beforeId);
      }
      const page = await api<Page>(`/api/admin/events/${eventId}/photos?${query}`, { signal });
      return { items: page.photos, next: page.nextCursor === null ? null : { before: page.nextCursor, beforeId: page.nextCursorId ?? null } };
    },
    [eventId, base],
  );
  return useCursorList(load, `${eventId}?${base}`);
}
