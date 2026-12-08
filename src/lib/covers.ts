import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { photos } from "@/lib/db/schema";

/**
 * The newest approved photos of each event, for the prints on its dashboard
 * card. Approved only: a photo waiting for moderation could be anything, and
 * the dashboard is the page shown on a laptop in a room. One small query per
 * event, on the (event, created) index: the dashboard lists five at most.
 */
export function latestVisiblePhotos(eventIds: string[], perEvent = 3): Map<string, string[]> {
  const db = getDb();
  return new Map(
    eventIds.map((id) => [
      id,
      db
        .select({ id: photos.id })
        .from(photos)
        .where(and(eq(photos.eventId, id), eq(photos.status, "visible")))
        .orderBy(desc(photos.createdAt))
        .limit(perEvent)
        .all()
        .map((row) => row.id),
    ]),
  );
}
