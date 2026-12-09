import "server-only";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { config } from "@/lib/config";
import { getDb } from "@/lib/db/client";
import { events, photos, type EventRow, type PhotoRow } from "@/lib/db/schema";
import { faceIndexing, faceResultVisible, faceSearchOpen, facePrintsExpireAt, type Viewer } from "@/lib/policy";
import { storage } from "@/lib/storage";
import { photoKey } from "@/lib/storage/files";
import { matchPhotos } from "./geometry";
import { FaceImageError, faceEngine, photoPrints } from "./engine";
import {
  dropFacesDb,
  ensureFaceEvent,
  eventPrints,
  faceCounts,
  facesDb,
  forgetEvent,
  forgetPhotos,
  getFaceEvent,
  indexedPhotoIds,
  requestBackfill,
  savePhotoPrints,
  storedEventIds,
} from "./store";

/**
 * "Find my photos": the prints of the faces in an event's visible photos,
 * kept while the event allows it (see `faceIndexing` in lib/policy.ts) and
 * deleted as soon as it doesn't, and the search a guest runs with a selfie.
 *
 * Indexing runs in the background, one photo at a time, from the display copy
 * (1600 px): from the scheduler, and right after an upload or an approval.
 * Only visible photos are read: a pending or hidden one has nothing in faces.db.
 */

export const faceInstance = () => config.faceSearch;

const globalForIndexer = globalThis as unknown as { guestrollFaceIndexing?: Promise<number>; guestrollFaceIndexingAgain?: boolean };

/** Visible photos (not videos) of the event the search may cover: from when it was turned on, or all of them once the hosts asked. */
function candidates(eventId: string, since: number | null): { id: string; createdAt: number }[] {
  return getDb()
    .select({ id: photos.id, createdAt: photos.createdAt })
    .from(photos)
    .where(and(eq(photos.eventId, eventId), eq(photos.status, "visible"), isNull(photos.mediaType)))
    .orderBy(asc(photos.createdAt), asc(photos.id))
    .all()
    .filter((p) => since === null || p.createdAt >= since);
}

function indexingEvents(now: number): EventRow[] {
  if (!faceInstance().enabled) return [];
  return getDb()
    .select()
    .from(events)
    .where(eq(events.faceSearch, true))
    .all()
    .filter((e) => faceIndexing(e, faceInstance(), now));
}

/**
 * Deletes every print the rules no longer allow: events gone, turned off,
 * with a private album or past their date, the whole feature off; photos
 * deleted, hidden or back to pending. Once nothing is left, the file goes too.
 * Runs on every scheduler tick, before indexing.
 */
export function purgeFaces(now = Date.now()): { events: number; photos: number } {
  const db = facesDb();
  if (!db) return { events: 0, photos: 0 };
  let eventsPurged = 0;
  let photosPurged = 0;
  for (const eventId of storedEventIds()) {
    const event = getDb().select().from(events).where(eq(events.id, eventId)).get();
    if (!event || !faceIndexing(event, faceInstance(), now)) {
      const expires = event ? facePrintsExpireAt(event, faceInstance().keepDays) : null;
      // Only a private album may come back: the event keeps when its search started, and nothing else.
      const comesBack = event !== undefined && faceInstance().enabled && event.faceSearch && (expires === null || now < expires);
      forgetEvent(eventId, comesBack);
      eventsPurged++;
      continue;
    }
    const indexed = [...indexedPhotoIds(eventId)];
    if (indexed.length === 0) continue;
    const kept = new Set<string>();
    for (let i = 0; i < indexed.length; i += 500) {
      const chunk = indexed.slice(i, i + 500);
      for (const row of getDb()
        .select({ id: photos.id })
        .from(photos)
        .where(and(inArray(photos.id, chunk), eq(photos.eventId, eventId), eq(photos.status, "visible")))
        .all())
        kept.add(row.id);
    }
    photosPurged += forgetPhotos(eventId, indexed.filter((id) => !kept.has(id)));
  }
  if (storedEventIds().length === 0) dropFacesDb();
  return { events: eventsPurged, photos: photosPurged };
}

/**
 * Indexes the photos waiting, oldest first, until none is left or `budgetMs`
 * has passed. One run at a time: a second call while one runs joins it.
 */
export function runFaceIndexing(budgetMs = 50_000, now = Date.now): Promise<number> {
  globalForIndexer.guestrollFaceIndexing ??= indexWaiting(budgetMs, now).finally(() => {
    globalForIndexer.guestrollFaceIndexing = undefined;
    // Photos that arrived during the run (it lists them as it starts): one more.
    if (globalForIndexer.guestrollFaceIndexingAgain) {
      globalForIndexer.guestrollFaceIndexingAgain = false;
      kickFaceIndexing();
    }
  });
  return globalForIndexer.guestrollFaceIndexing;
}

/** Starts indexing soon, without waiting for the scheduler: after an upload or an approval. */
export function kickFaceIndexing(): void {
  if (!faceInstance().enabled) return;
  if (globalForIndexer.guestrollFaceIndexing) {
    globalForIndexer.guestrollFaceIndexingAgain = true;
    return;
  }
  setTimeout(() => void runFaceIndexing().catch((error) => console.error("[faces]", error)), 0).unref?.();
}

async function indexWaiting(budgetMs: number, now: () => number): Promise<number> {
  const start = now();
  let indexed = 0;
  for (const event of indexingEvents(start)) {
    const registered = ensureFaceEvent(event.id, start);
    const done = indexedPhotoIds(event.id);
    for (const photo of candidates(event.id, registered.backfill ? null : registered.enabledAt)) {
      if (done.has(photo.id)) continue;
      if (now() - start > budgetMs) return indexed;
      // Checked again just before: the hosts may have turned it off, or hidden the photo, meanwhile.
      const fresh = getDb().select().from(events).where(eq(events.id, event.id)).get();
      if (!fresh || !faceIndexing(fresh, faceInstance(), now())) break;
      await indexPhoto(event.id, photo.id);
      indexed++;
    }
  }
  return indexed;
}

async function indexPhoto(eventId: string, photoId: string): Promise<void> {
  const file = await storage().read(photoKey(eventId, photoId, "display")).catch(() => null);
  let prints: Float32Array[] = [];
  if (file) {
    try {
      prints = await photoPrints(file);
    } catch (error) {
      // An unreadable photo counts as looked at, without faces: never tried again.
      if (!(error instanceof FaceImageError)) throw error;
    }
  }
  // Still visible, and still in an event that allows it: otherwise nothing is written.
  const photo = getDb().select({ status: photos.status }).from(photos).where(and(eq(photos.id, photoId), eq(photos.eventId, eventId))).get();
  const event = getDb().select().from(events).where(eq(events.id, eventId)).get();
  if (photo?.status !== "visible" || !event || !faceIndexing(event, faceInstance())) return;
  savePhotoPrints(eventId, photoId, prints);
}

/** Turns the search on or off for an event. Off deletes every print of it at once. */
export function setFaceSearch(eventId: string, on: boolean, now = Date.now()): EventRow | undefined {
  const row = getDb().update(events).set({ faceSearch: on }).where(eq(events.id, eventId)).returning().get();
  if (!row) return undefined;
  if (on) {
    ensureFaceEvent(eventId, now);
    kickFaceIndexing();
  } else {
    forgetEvent(eventId);
    if (storedEventIds().length === 0) dropFacesDb();
  }
  return row;
}

/** The hosts ask for the photos sent before the search was turned on. */
export function indexExistingPhotos(eventId: string, now = Date.now()): void {
  requestBackfill(eventId, now);
  kickFaceIndexing();
}

export interface FaceStatus {
  /** FACE_SEARCH: the instance allows it. */
  available: boolean;
  enabled: boolean;
  /** Prints are computed and kept now (see `faceIndexing`). */
  indexing: boolean;
  /** With a private album, nothing is analysed. */
  privateAlbum: boolean;
  /** When the prints will be deleted (the event ended), or were. */
  expiresAt: number | null;
  expired: boolean;
  /** Analysing already, but guests can only search once the event is over (album shared after it). */
  afterEvent: boolean;
  keepDays: number;
  /** Visible photos the search covers, and how many of them were looked at. */
  photos: number;
  indexed: number;
  faces: number;
  /** Visible photos sent before the search was turned on, not covered until the hosts ask. */
  earlier: number;
  backfill: boolean;
}

export function faceStatus(event: EventRow, now = Date.now()): FaceStatus {
  const instance = faceInstance();
  const indexing = faceIndexing(event, instance, now);
  const registered = event.faceSearch ? getFaceEvent(event.id) : undefined;
  const all = indexing ? candidates(event.id, null) : [];
  const since = registered && !registered.backfill ? registered.enabledAt : null;
  const covered = since === null ? all : all.filter((p) => p.createdAt >= since);
  const done = indexing ? indexedPhotoIds(event.id) : new Set<string>();
  const counts = indexing ? faceCounts(event.id) : { photos: 0, faces: 0 };
  const expiresAt = facePrintsExpireAt(event, instance.keepDays);
  return {
    available: instance.enabled,
    enabled: event.faceSearch,
    indexing,
    privateAlbum: event.sharedAlbum === "off",
    expiresAt,
    expired: expiresAt !== null && now >= expiresAt,
    afterEvent: indexing && !faceSearchOpen(event, instance, now),
    keepDays: instance.keepDays,
    photos: covered.length,
    indexed: covered.filter((p) => done.has(p.id)).length,
    faces: counts.faces,
    earlier: all.length - covered.length,
    backfill: registered?.backfill ?? false,
  };
}

/**
 * The photos of the event this guest appears in, best match first, among the
 * ones they may see (visible, and the album shared with them). The print
 * passed in is the only trace of the selfie; it is not kept.
 */
export function searchFaces(event: EventRow, print: Float32Array, viewer: Viewer): PhotoRow[] {
  const ids = matchPhotos(print, eventPrints(event.id));
  if (ids.length === 0) return [];
  const rows = new Map(
    getDb()
      .select()
      .from(photos)
      .where(and(eq(photos.eventId, event.id), inArray(photos.id, ids)))
      .all()
      .map((p) => [p.id, p]),
  );
  return ids.map((id) => rows.get(id)).filter((p): p is PhotoRow => p !== undefined && faceResultVisible(event, p, viewer));
}

/** For tests and shutdown: ends the worker. */
export const stopFaceEngine = () => faceEngine.stop();
