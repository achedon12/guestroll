import "server-only";
import { and, count, desc, eq, inArray, isNotNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { blurryThreshold, findDuplicate, type Analysis } from "@/lib/images/analysis";
import { getDb } from "@/lib/db/client";
import { photoReactions, photos, type EventRow, type PhotoRow } from "@/lib/db/schema";
import { isEventAdmin, type AdminScope, type Viewer } from "@/lib/policy";
import { NO_SPOT } from "@/lib/constants";
import { spotCondition } from "@/lib/spots";
import { deletePhotoFiles } from "@/lib/storage/files";

/** The client only ever receives ids and URLs that go back through `/api/media`. */
export interface PhotoDto {
  id: string;
  width: number;
  height: number;
  guestName: string | null;
  status: PhotoRow["status"];
  mine: boolean;
  downloads?: number;
  favorite?: boolean;
  challengeId: string | null;
  createdAt: number;
  /** Set for a video: play it from `/api/media/<id>?v=play`, its grid images are its poster. */
  video?: { durationMs: number };
  /** Admins only: probably blurry, by the event's own standard (see `blurryThreshold`). */
  blurry?: boolean;
  /** Admins only: the earlier photo of the event this one repeats. */
  duplicateOf?: string | null;
  /** Admins only: the place (table) it was sent from, null for none. */
  spotId?: string | null;
  /**
   * Hearts from guests, on visible photos only (see `withReactions`): for the
   * admins always, for guests while the event takes hearts. Never who.
   */
  reactions?: number;
  /** Guests only: whether this guest put a heart on it. */
  reacted?: boolean;
}

/**
 * `blurryBelow`: the event's threshold, when the caller lists for an admin
 * (`eventBlurThreshold`); without it, no photo is flagged.
 */
export function toPhotoDto(photo: PhotoRow, viewer: Pick<Viewer, "admin" | "guestId">, blurryBelow?: number): PhotoDto {
  return {
    id: photo.id,
    width: photo.width,
    height: photo.height,
    guestName: photo.guestName,
    status: photo.status,
    mine: viewer.guestId !== undefined && photo.guestId === viewer.guestId,
    challengeId: photo.challengeId,
    ...(photo.mediaType ? { video: { durationMs: photo.durationMs ?? 0 } } : {}),
    // The hosts' picks and counters stay theirs: guests and links never see them.
    ...(isEventAdmin(photo.eventId, viewer)
      ? {
          downloads: photo.downloads,
          favorite: photo.favorite,
          blurry: blurryBelow !== undefined && photo.sharpness !== null && photo.sharpness < blurryBelow,
          duplicateOf: photo.duplicateOf,
          spotId: photo.spotId,
        }
      : {}),
    createdAt: photo.createdAt,
  };
}

export function getPhoto(id: string): PhotoRow | undefined {
  return getDb().select().from(photos).where(eq(photos.id, id)).get();
}

type NewPhoto = Omit<PhotoRow, "downloads" | "createdAt" | "favorite" | "challengeId" | "spotId" | "sharpness" | "hash" | "duplicateOf" | "mediaType" | "durationMs" | "uploadKey"> & {
  uploadKey?: string | null;
  mediaType?: PhotoRow["mediaType"];
  durationMs?: number | null;
  challengeId?: string | null;
  spotId?: string | null;
  analysis?: Analysis;
};

/** With an analysis, the photo is checked against the event's earlier ones for a duplicate. */
export function insertPhoto({ analysis, ...photo }: NewPhoto): PhotoRow {
  const duplicateOf = analysis ? findDuplicate(analysis.hash, analysedPhotos(photo.eventId)) : null;
  return getDb()
    .insert(photos)
    .values({ ...photo, sharpness: analysis?.sharpness ?? null, hash: analysis?.hash ?? null, duplicateOf })
    .returning()
    .get();
}

/** The photo this guest already sent with this key (see lib/uploadKey.ts), if any. */
export function findPhotoByUploadKey(eventId: string, guestId: string, uploadKey: string): PhotoRow | undefined {
  return getDb()
    .select()
    .from(photos)
    .where(and(eq(photos.eventId, eventId), eq(photos.guestId, guestId), eq(photos.uploadKey, uploadKey)))
    .get();
}

/**
 * `insertPhoto` for an upload that may be a resend. When the guest's key is
 * already taken (a request that got in first, between the caller's lookup and
 * this insert), the row already there is returned with `created: false`: the
 * caller then drops the files it wrote for nothing.
 */
export function insertPhotoOnce(photo: NewPhoto): { photo: PhotoRow; created: boolean } {
  try {
    return { photo: insertPhoto(photo), created: true };
  } catch (error) {
    if (!photo.uploadKey || !isUniqueViolation(error)) throw error;
    const existing = findPhotoByUploadKey(photo.eventId, photo.guestId, photo.uploadKey);
    if (!existing) throw error;
    return { photo: existing, created: false };
  }
}

/** better-sqlite3's error, whether drizzle passes it through or wraps it (`cause`). */
function isUniqueViolation(error: unknown): boolean {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    if ((e as { code?: unknown }).code === "SQLITE_CONSTRAINT_UNIQUE") return true;
  }
  return false;
}

/** The event's analysed photos, oldest first: a duplicate points at the first of its kind. */
export function analysedPhotos(eventId: string, before?: number): { id: string; hash: string | null }[] {
  const filters: SQL[] = [eq(photos.eventId, eventId), isNotNull(photos.hash)];
  // `created_at` has second precision: a photo of the same second counts as earlier
  // (the caller excludes the photo itself by its still-null hash).
  if (before !== undefined) filters.push(lte(photos.createdAt, before));
  return getDb().select({ id: photos.id, hash: photos.hash }).from(photos).where(and(...filters)).orderBy(photos.createdAt, photos.id).all();
}

export function countGuestPhotos(eventId: string, guestId: string): number {
  return (
    getDb()
      .select({ n: count() })
      .from(photos)
      .where(and(eq(photos.eventId, eventId), eq(photos.guestId, guestId), ne(photos.status, "hidden")))
      .get()?.n ?? 0
  );
}

export interface ListOptions {
  /** `createdAt` of the last photo already shown; newest-first pagination. */
  before?: number;
  /**
   * With `before`: the id of that last photo. Photos uploaded in parallel share
   * a millisecond, so `createdAt` alone would skip the rest of that millisecond.
   * Optional so the guest routes keep their exact behaviour.
   */
  beforeId?: string;
  limit?: number;
  status?: PhotoRow["status"];
  favorite?: boolean;
  challengeId?: string;
  spotId?: string;
  /** Album only: the photos under this sharpness (the event's `eventBlurThreshold`). */
  blurryBelow?: number;
  /** Album only: the photos that repeat an earlier one. */
  duplicates?: boolean;
  /**
   * Album only: the visible photos with at least one heart, most hearts first
   * (then newest first). Paged with `beforeLoves`, the count of the last photo
   * shown, along with `before` and `beforeId`.
   */
  loved?: boolean;
  beforeLoves?: number;
}

/** A photo's hearts, as a subquery on its row: "most loved" filters and sorts on it. */
const loves = sql<number>`(select count(*) from ${photoReactions} where ${photoReactions.photoId} = ${photos.id})`;

/** Matches `orderBy(desc(loves), desc(createdAt), desc(id))`: what comes after the row `(beforeLoves, before, beforeId)`. */
function lovedCursor(beforeLoves: number, before: number, beforeId?: string): SQL {
  return or(sql`${loves} < ${beforeLoves}`, and(sql`${loves} = ${beforeLoves}`, beforeCursor(before, beforeId)))!;
}

/**
 * `"album"` lists the whole album (the caller already checked it may: an admin
 * of the event, or a gallery link with `status: "visible"`). A guest id lists
 * that guest's own photos, with the same rule as `canViewPhoto`; with `shared`
 * (the caller checked `albumShared`), the others' visible photos too.
 */
export function listPhotos(event: EventRow, who: "album" | { guestId?: string; shared?: boolean }, options: ListOptions = {}): PhotoRow[] {
  const limit = Math.min(Math.max(options.limit ?? 60, 1), 200);
  const filters: SQL[] = [eq(photos.eventId, event.id)];

  if (options.challengeId) filters.push(eq(photos.challengeId, options.challengeId));
  const spot = spotCondition(photos.spotId, options.spotId);
  if (spot) filters.push(spot);
  if (who === "album") {
    if (options.status) filters.push(eq(photos.status, options.status));
    if (options.favorite) filters.push(eq(photos.favorite, true));
    if (options.blurryBelow !== undefined) filters.push(lt(photos.sharpness, options.blurryBelow));
    if (options.duplicates) filters.push(isNotNull(photos.duplicateOf));
    if (options.loved) filters.push(eq(photos.status, "visible"), sql`${loves} > 0`);
  } else if (who.shared) {
    const own = who.guestId ? and(eq(photos.guestId, who.guestId), ne(photos.status, "hidden")) : undefined;
    filters.push(or(eq(photos.status, "visible"), own)!);
  } else {
    if (!who.guestId) return [];
    filters.push(eq(photos.guestId, who.guestId), ne(photos.status, "hidden"));
  }
  const loved = who === "album" && options.loved === true;
  if (options.before) {
    filters.push(loved && options.beforeLoves !== undefined ? lovedCursor(options.beforeLoves, options.before, options.beforeId) : beforeCursor(options.before, options.beforeId));
  }

  return getDb()
    .select()
    .from(photos)
    .where(and(...filters))
    .orderBy(...(loved ? [desc(loves)] : []), desc(photos.createdAt), desc(photos.id))
    .limit(limit)
    .all();
}

export interface PhotoCounts {
  all: number;
  pending: number;
  visible: number;
  hidden: number;
  favorites: number;
  blurry: number;
  duplicates: number;
  /** Visible photos with at least one heart. */
  loved: number;
}

/**
 * How many photos each moderation filter shows, in one pass over the event's
 * rows (the `photos_event_idx` range). `blurryBelow` is `eventBlurThreshold`.
 */
export function countPhotosByFilter(eventId: string, blurryBelow: number, options: { challengeId?: string; spotId?: string } = {}): PhotoCounts {
  const filters: SQL[] = [eq(photos.eventId, eventId)];
  if (options.challengeId) filters.push(eq(photos.challengeId, options.challengeId));
  const spot = spotCondition(photos.spotId, options.spotId);
  if (spot) filters.push(spot);
  const when = (condition: SQL) => sql<number>`coalesce(sum(case when ${condition} then 1 else 0 end), 0)`;
  const row = getDb()
    .select({
      all: count(),
      pending: when(sql`${photos.status} = 'pending'`),
      visible: when(sql`${photos.status} = 'visible'`),
      hidden: when(sql`${photos.status} = 'hidden'`),
      favorites: when(sql`${photos.favorite} = 1`),
      blurry: when(sql`${photos.sharpness} < ${blurryBelow}`),
      duplicates: when(sql`${photos.duplicateOf} is not null`),
      loved: when(sql`${photos.status} = 'visible' and exists (select 1 from ${photoReactions} where ${photoReactions.photoId} = ${photos.id})`),
    })
    .from(photos)
    .where(and(...filters))
    .get();
  const n = (v: unknown) => Number(v ?? 0);
  return { all: n(row?.all), pending: n(row?.pending), visible: n(row?.visible), hidden: n(row?.hidden), favorites: n(row?.favorites), blurry: n(row?.blurry), duplicates: n(row?.duplicates), loved: n(row?.loved) };
}

/** Pending photos of one event: the tab badge, without the whole statistics. */
export function countPending(eventId: string): number {
  return (
    getDb()
      .select({ n: count() })
      .from(photos)
      .where(and(eq(photos.eventId, eventId), eq(photos.status, "pending")))
      .get()?.n ?? 0
  );
}

/** Pending photos of every event `scope` may see, ended ones included. */
export function countPendingInScope(scope: AdminScope): number {
  if (!scope.all && scope.eventIds.length === 0) return 0;
  return (
    getDb()
      .select({ n: count() })
      .from(photos)
      .where(and(eq(photos.status, "pending"), scope.all ? undefined : inArray(photos.eventId, [...scope.eventIds])))
      .get()?.n ?? 0
  );
}

/** Visible photos per event, for the given events only; an event without any is absent. */
export function countVisibleByEvent(eventIds: readonly string[]): Map<string, number> {
  if (eventIds.length === 0) return new Map();
  return new Map(
    getDb()
      .select({ eventId: photos.eventId, n: count() })
      .from(photos)
      .where(and(eq(photos.status, "visible"), inArray(photos.eventId, [...eventIds])))
      .groupBy(photos.eventId)
      .all()
      .map((r) => [r.eventId, r.n]),
  );
}

/** The ids `listPhotos` would page through for an admin, newest first, at most `cap`: "select all" across pages. */
type AdminFilters = Omit<ListOptions, "before" | "beforeId" | "beforeLoves" | "limit">;

/** The photos of one event under the admin's filters, as the list shows them. */
function adminFilters(eventId: string, options: AdminFilters): SQL[] {
  const filters: SQL[] = [eq(photos.eventId, eventId)];
  if (options.challengeId) filters.push(eq(photos.challengeId, options.challengeId));
  const spot = spotCondition(photos.spotId, options.spotId);
  if (spot) filters.push(spot);
  if (options.status) filters.push(eq(photos.status, options.status));
  if (options.favorite) filters.push(eq(photos.favorite, true));
  if (options.blurryBelow !== undefined) filters.push(lt(photos.sharpness, options.blurryBelow));
  if (options.duplicates) filters.push(isNotNull(photos.duplicateOf));
  if (options.loved) filters.push(eq(photos.status, "visible"), sql`${loves} > 0`);
  return filters;
}

/**
 * How many photos each place holds under the other filters (the status tab, the
 * challenge): the counts of the place filter, by place id, `none` for no place.
 */
export function countPhotosBySpot(eventId: string, options: AdminFilters): Record<string, number> {
  const rows = getDb()
    .select({ spotId: photos.spotId, n: count() })
    .from(photos)
    .where(and(...adminFilters(eventId, { ...options, spotId: undefined })))
    .groupBy(photos.spotId)
    .all();
  return Object.fromEntries(rows.map((r) => [r.spotId ?? NO_SPOT, r.n]));
}

export function listPhotoIds(event: EventRow, options: AdminFilters, cap: number): { id: string; pendingVideo: boolean }[] {
  const filters = adminFilters(event.id, options);
  return getDb()
    .select({ id: photos.id, mediaType: photos.mediaType, status: photos.status })
    .from(photos)
    .where(and(...filters))
    .orderBy(...(options.loved ? [desc(loves)] : []), desc(photos.createdAt), desc(photos.id))
    .limit(cap)
    .all()
    .map((r) => ({ id: r.id, pendingVideo: r.mediaType !== null && r.status === "pending" }));
}

/** Matches `orderBy(desc(createdAt), desc(id))`: what comes after the row `(before, beforeId)`. */
function beforeCursor(before: number, beforeId?: string): SQL {
  if (!beforeId) return lt(photos.createdAt, before);
  return or(lt(photos.createdAt, before), and(eq(photos.createdAt, before), lt(photos.id, beforeId)))!;
}

/** `visible`: the album as links show it; `favorites`: the visible favorites; `all`: everything, hidden included. */
export function listForArchive(eventId: string, scope: "visible" | "favorites" | "all"): PhotoRow[] {
  const filters: SQL[] = [eq(photos.eventId, eventId)];
  if (scope !== "all") filters.push(eq(photos.status, "visible"));
  if (scope === "favorites") filters.push(eq(photos.favorite, true));
  return getDb()
    .select()
    .from(photos)
    .where(and(...filters))
    .orderBy(photos.createdAt)
    .all();
}

export function setFavorite(ids: string[], eventId: string, favorite: boolean): number {
  if (ids.length === 0) return 0;
  return getDb()
    .update(photos)
    .set({ favorite })
    .where(and(eq(photos.eventId, eventId), inArray(photos.id, ids)))
    .run().changes;
}

export function setPhotoStatus(ids: string[], eventId: string, status: PhotoRow["status"]): number {
  if (ids.length === 0) return 0;
  return getDb()
    .update(photos)
    .set({ status })
    .where(and(eq(photos.eventId, eventId), inArray(photos.id, ids)))
    .run().changes;
}

export async function deletePhotos(ids: string[], eventId: string): Promise<number> {
  if (ids.length === 0) return 0;
  const deleted = getDb()
    .delete(photos)
    .where(and(eq(photos.eventId, eventId), inArray(photos.id, ids)))
    .returning({ id: photos.id })
    .all();
  await Promise.all(deleted.map((p) => deletePhotoFiles(eventId, p.id)));
  return deleted.length;
}

export function incrementDownloads(ids: string[]): void {
  if (ids.length === 0) return;
  getDb()
    .update(photos)
    .set({ downloads: sql`${photos.downloads} + 1` })
    .where(inArray(photos.id, ids))
    .run();
}

export function countVisiblePhotos(eventId: string, favoritesOnly = false): number {
  const filters: SQL[] = [eq(photos.eventId, eventId), eq(photos.status, "visible")];
  if (favoritesOnly) filters.push(eq(photos.favorite, true));
  return getDb().select({ n: count() }).from(photos).where(and(...filters)).get()?.n ?? 0;
}

export function countFavorites(eventId: string): number {
  return getDb().select({ n: count() }).from(photos).where(and(eq(photos.eventId, eventId), eq(photos.favorite, true))).get()?.n ?? 0;
}

/** Only the guest who took it: the row is matched on event, photo AND guest. */
export async function deleteGuestPhoto(photoId: string, eventId: string, guestId: string): Promise<boolean> {
  const deleted = getDb()
    .delete(photos)
    .where(and(eq(photos.id, photoId), eq(photos.eventId, eventId), eq(photos.guestId, guestId)))
    .returning({ id: photos.id })
    .get();
  if (deleted) await deletePhotoFiles(eventId, deleted.id);
  return Boolean(deleted);
}

/** Sharpness under which this event's photos are flagged blurry, from its analysed photos. */
export function eventBlurThreshold(eventId: string): number {
  const scores = getDb()
    .select({ s: photos.sharpness })
    .from(photos)
    .where(and(eq(photos.eventId, eventId), isNotNull(photos.sharpness)))
    .all()
    .map((r) => r.s!);
  return blurryThreshold(scores);
}
