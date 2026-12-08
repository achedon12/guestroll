import "server-only";
import { and, count, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { photoReactions, photos } from "@/lib/db/schema";
import type { PhotoDto } from "@/lib/photos";

/**
 * Puts the guest's heart on the photo (`on`) or takes it back. Idempotent both
 * ways: a second heart from the same guest, even sent at the same moment by a
 * double tap, hits the unique index and is dropped. The caller checked
 * `canReact`. Returns the photo's count afterwards.
 */
export function setReaction(photo: { id: string; eventId: string }, guestId: string, on: boolean): number {
  const db = getDb();
  if (on) {
    db.insert(photoReactions).values({ photoId: photo.id, eventId: photo.eventId, guestId }).onConflictDoNothing().run();
  } else {
    db.delete(photoReactions)
      .where(and(eq(photoReactions.photoId, photo.id), eq(photoReactions.guestId, guestId)))
      .run();
  }
  return countReactions(photo.id);
}

export function countReactions(photoId: string): number {
  return getDb().select({ n: count() }).from(photoReactions).where(eq(photoReactions.photoId, photoId)).get()?.n ?? 0;
}

/**
 * Adds the heart count to the visible photos of a page (one query for the page),
 * and, with a guest id, whether that guest put one. Pending and hidden photos
 * get none: a hidden photo's hearts stop counting (they come back if it is
 * approved again), and nobody can react to a pending one.
 */
export function withReactions(dtos: PhotoDto[], guestId?: string): PhotoDto[] {
  const ids = dtos.filter((p) => p.status === "visible").map((p) => p.id);
  if (ids.length === 0) return dtos;
  const db = getDb();
  const counts = new Map(
    db
      .select({ photoId: photoReactions.photoId, n: count() })
      .from(photoReactions)
      .where(inArray(photoReactions.photoId, ids))
      .groupBy(photoReactions.photoId)
      .all()
      .map((r) => [r.photoId, r.n]),
  );
  const mine = guestId
    ? new Set(
        db
          .select({ photoId: photoReactions.photoId })
          .from(photoReactions)
          .where(and(eq(photoReactions.guestId, guestId), inArray(photoReactions.photoId, ids)))
          .all()
          .map((r) => r.photoId),
      )
    : null;
  return dtos.map((p) =>
    p.status !== "visible" ? p : { ...p, reactions: counts.get(p.id) ?? 0, ...(mine ? { reacted: mine.has(p.id) } : {}) },
  );
}

export interface ReactionStats {
  /** Hearts on the event's visible photos. */
  total: number;
  /** The most loved visible photos, most hearts first (newest first on a tie). */
  top: { id: string; reactions: number; guestName: string | null }[];
}

/** One event's hearts, for its stats tab: hidden, pending and deleted photos don't count. */
export function reactionStats(eventId: string, limit = 6): ReactionStats {
  const db = getDb();
  const visible = and(eq(photoReactions.eventId, eventId), eq(photos.status, "visible"));
  const total =
    db
      .select({ n: count() })
      .from(photoReactions)
      .innerJoin(photos, eq(photos.id, photoReactions.photoId))
      .where(visible)
      .get()?.n ?? 0;
  const top = db
    .select({ id: photos.id, reactions: count(), guestName: photos.guestName })
    .from(photoReactions)
    .innerJoin(photos, eq(photos.id, photoReactions.photoId))
    .where(visible)
    .groupBy(photos.id)
    .orderBy(desc(count()), desc(photos.createdAt), desc(photos.id))
    .limit(limit)
    .all();
  return { total, top };
}
