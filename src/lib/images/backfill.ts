import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { photos } from "@/lib/db/schema";
import { analysedPhotos } from "@/lib/photos";
import { storage } from "@/lib/storage";
import { photoKey } from "@/lib/storage/files";
import { analyze, findDuplicate } from "./analysis";

/**
 * Analyses photos sent before the analysis existed (or before it measured
 * exposure), a few per scheduler tick, oldest first so a duplicate always
 * points at the earlier shot. Reads the display copy: 1600 px is plenty for a
 * 512 px measure and a 9×8 hash. `eventId`: that event's photos only (the
 * hosts' "Analyse existing photos").
 */
export async function analysePending(limit = 20, eventId?: string): Promise<number> {
  const pending = getDb()
    .select({ id: photos.id, eventId: photos.eventId, createdAt: photos.createdAt, hash: photos.hash })
    .from(photos)
    // Videos are never analysed: two clips of the same table are not a duplicate.
    .where(and(isNull(photos.brightness), isNull(photos.mediaType), eventId ? eq(photos.eventId, eventId) : undefined))
    .orderBy(asc(photos.createdAt), asc(photos.id))
    .limit(limit)
    .all();
  for (const photo of pending) {
    const file = await storage().read(photoKey(photo.eventId, photo.id, "display")).catch(() => null);
    // An unreadable file gets an empty hash and a brightness of -1: never compared, never tried again.
    const analysis = file ? await analyze(file).catch(() => null) : null;
    const exposure = analysis ? { brightness: analysis.brightness, contrast: analysis.contrast } : { brightness: -1 };
    // A photo analysed before keeps its sharpness, hash and duplicate link: only the exposure is new.
    const first =
      photo.hash === null
        ? analysis
          ? { sharpness: analysis.sharpness, hash: analysis.hash, duplicateOf: findDuplicate(analysis.hash, analysedPhotos(photo.eventId, photo.createdAt)) }
          : { hash: "" }
        : {};
    getDb()
      .update(photos)
      .set({ ...first, ...exposure })
      .where(and(eq(photos.id, photo.id), isNull(photos.brightness)))
      .run();
  }
  return pending.length;
}
