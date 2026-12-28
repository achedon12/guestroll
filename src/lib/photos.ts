import "server-only";
import { and, count, desc, eq, inArray, isNotNull, isNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { blurryThreshold, findDuplicate, hammingDistance, type Analysis } from "@/lib/images/analysis";
import { nudityAvailable } from "@/lib/moderation/nudity";
import { levelFor, photoFlags } from "@/lib/moderation/reasons";
import type { PhotoReview } from "@/lib/moderation/review";
import { readAutoModeration } from "@/lib/moderation/settings";
import { getDb } from "@/lib/db/client";
import { photoReactions, photos, type EventRow, type PhotoRow } from "@/lib/db/schema";
import { canReadCaption, captionWrite, isEventAdmin, type AdminScope, type Viewer } from "@/lib/policy";
import { NO_SPOT } from "@/lib/constants";
import { spotCondition } from "@/lib/spots";
import { countByMoment } from "@/lib/eventMoments";
import type { MomentRange } from "@/lib/moments";
import { deletePhotoFiles } from "@/lib/storage/files";
import { forgetPhotos } from "@/lib/faces/store";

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
  /** When it was taken, from its EXIF date, when the app trusts one (see `shotTime`): moments sort by it. */
  takenAt?: number;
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
  /** The guest's caption, when this viewer may read it (see `canReadCaption`). Plain text. */
  caption?: string;
  /** Its state, for the event's admins and for the guest who wrote it. */
  captionStatus?: NonNullable<PhotoRow["captionStatus"]>;
  /** Admins only, from their list: why the automatic checks flagged it (see lib/moderation/review.ts). */
  review?: PhotoReview;
  /** The guest's own photos only: whether they can write, change or remove its caption now. */
  captionEditable?: boolean;
}

/**
 * `blurryBelow`: the event's threshold, when the caller lists for an admin
 * (`eventBlurThreshold`); without it, no photo is flagged. `event`: its caption
 * setting, for guests and gallery links; without it they read no caption.
 */
export function toPhotoDto(photo: PhotoRow, viewer: Pick<Viewer, "admin" | "guestId" | "booth">, blurryBelow?: number, event?: Pick<EventRow, "guestCaptions">): PhotoDto {
  const mine = viewer.guestId !== undefined && photo.guestId === viewer.guestId;
  const admin = isEventAdmin(photo.eventId, viewer);
  // Admins read every caption; the others only with the event's setting at hand.
  const captions = admin || event ? { id: photo.eventId, guestCaptions: admin || event!.guestCaptions } : undefined;
  const readable = captions !== undefined && canReadCaption(captions, photo, viewer);
  return {
    id: photo.id,
    width: photo.width,
    height: photo.height,
    guestName: photo.guestName,
    status: photo.status,
    mine,
    challengeId: photo.challengeId,
    ...(readable ? { caption: photo.caption! } : {}),
    // Admins get the state even without text: "removed" (hidden, no caption) is locked too.
    ...((admin && photo.captionStatus !== null) || (readable && mine) ? { captionStatus: photo.captionStatus! } : {}),
    ...(mine && !admin && event ? { captionEditable: captionWrite({ id: photo.eventId, guestCaptions: event.guestCaptions }, photo, viewer) === "ok" } : {}),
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
    ...(photo.takenAt !== null && photo.takenAt !== undefined ? { takenAt: photo.takenAt } : {}),
  };
}

export function getPhoto(id: string): PhotoRow | undefined {
  return getDb().select().from(photos).where(eq(photos.id, id)).get();
}

type Analysed = "sharpness" | "hash" | "duplicateOf" | "brightness" | "contrast" | "nudity" | "nudityCheck" | "held" | "reviewedAt";
type NewPhoto = Omit<PhotoRow, "downloads" | "createdAt" | "favorite" | "challengeId" | "spotId" | Analysed | "mediaType" | "durationMs" | "uploadKey" | "caption" | "captionStatus" | "captionByHost" | "takenAt" | "takenLocal" | "unframed"> & {
  takenAt?: number | null;
  unframed?: boolean;
  takenLocal?: string | null;
  uploadKey?: string | null;
  caption?: string | null;
  captionStatus?: PhotoRow["captionStatus"];
  mediaType?: PhotoRow["mediaType"];
  durationMs?: number | null;
  challengeId?: string | null;
  spotId?: string | null;
  analysis?: Analysis;
  /**
   * The event, for its automatic moderation (lib/moderation): the nudity check
   * is queued when it's on, and with `hold`, a guest's photo the checks flag
   * waits as pending. Without it (an import by the hosts), nothing is held.
   */
  moderate?: Pick<EventRow, "id" | "autoModeration">;
  /** The hosts' own photo: checked like the others, never held. */
  trusted?: boolean;
};

/** With an analysis, the photo is checked against the event's earlier ones for a duplicate. */
export function insertPhoto({ analysis, moderate, trusted, ...photo }: NewPhoto): PhotoRow {
  const earlier = analysis ? analysedPhotos(photo.eventId) : [];
  const duplicateOf = analysis ? findDuplicate(analysis.hash, earlier) : null;
  let { status } = photo;
  let held = false;
  let nudityCheck: PhotoRow["nudityCheck"] = null;
  if (moderate && !photo.mediaType) {
    const settings = readAutoModeration(moderate.autoModeration);
    if (settings.nudity !== "off" && nudityAvailable()) nudityCheck = "queued";
    if (status === "visible" && !trusted) {
      // A copy of a photo the hosts hid is no duplicate to sort any more (as in "To review").
      const root = duplicateOf ? earlier.find((p) => p.id === duplicateOf && p.status !== "hidden") : undefined;
      const flags = analysis
        ? photoFlags({ ...analysis, nudity: null, duplicateDistance: root?.hash ? hammingDistance(analysis.hash, root.hash) : null }, settings, eventBlurThreshold(photo.eventId))
        : [];
      // Held until the check ran: the guests never see it before.
      held = levelFor(flags, settings) === "hold" || (settings.nudity === "hold" && nudityCheck === "queued");
      if (held) status = "pending";
    }
  }
  return getDb()
    .insert(photos)
    .values({ ...photo, status, held, nudityCheck, sharpness: analysis?.sharpness ?? null, hash: analysis?.hash ?? null, brightness: analysis?.brightness ?? null, contrast: analysis?.contrast ?? null, duplicateOf })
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
export function analysedPhotos(eventId: string, before?: number): { id: string; hash: string | null; status: PhotoRow["status"] }[] {
  const filters: SQL[] = [eq(photos.eventId, eventId), isNotNull(photos.hash)];
  // `created_at` has second precision: a photo of the same second counts as earlier
  // (the caller excludes the photo itself by its still-null hash).
  if (before !== undefined) filters.push(lte(photos.createdAt, before));
  return getDb().select({ id: photos.id, hash: photos.hash, status: photos.status }).from(photos).where(and(...filters)).orderBy(photos.createdAt, photos.id).all();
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
  /** The photos of one moment of the programme, as `momentCondition` builds it. */
  moment?: SQL;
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
  /** Album only: the photos whose caption waits for the hosts. */
  captions?: boolean;
  /** Album only: the photos "To review" (`reviewFilter` in lib/moderation/review.ts). */
  review?: SQL;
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
  if (options.moment) filters.push(options.moment);
  if (who === "album") {
    if (options.status) filters.push(eq(photos.status, options.status));
    if (options.favorite) filters.push(eq(photos.favorite, true));
    if (options.blurryBelow !== undefined) filters.push(lt(photos.sharpness, options.blurryBelow));
    if (options.duplicates) filters.push(isNotNull(photos.duplicateOf));
    if (options.loved) filters.push(eq(photos.status, "visible"), sql`${loves} > 0`);
    // A hidden photo's caption shows nowhere: nothing to approve there.
    if (options.captions) filters.push(eq(photos.captionStatus, "pending"), ne(photos.status, "hidden"));
    if (options.review) filters.push(options.review);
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
  /** Photos whose caption waits for the hosts. */
  captions: number;
  /** Photos "To review" (with `options.review`, else 0). */
  toReview: number;
}

/**
 * How many photos each moderation filter shows, in one pass over the event's
 * rows (the `photos_event_idx` range). `blurryBelow` is `eventBlurThreshold`.
 */
export function countPhotosByFilter(eventId: string, blurryBelow: number, options: { challengeId?: string; spotId?: string; moment?: SQL; review?: SQL } = {}): PhotoCounts {
  const filters: SQL[] = [eq(photos.eventId, eventId)];
  if (options.challengeId) filters.push(eq(photos.challengeId, options.challengeId));
  const spot = spotCondition(photos.spotId, options.spotId);
  if (spot) filters.push(spot);
  if (options.moment) filters.push(options.moment);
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
      captions: when(sql`${photos.captionStatus} = 'pending' and ${photos.status} <> 'hidden'`),
      toReview: options.review ? when(options.review) : sql<number>`0`,
    })
    .from(photos)
    .where(and(...filters))
    .get();
  const n = (v: unknown) => Number(v ?? 0);
  return { all: n(row?.all), pending: n(row?.pending), visible: n(row?.visible), hidden: n(row?.hidden), favorites: n(row?.favorites), blurry: n(row?.blurry), duplicates: n(row?.duplicates), loved: n(row?.loved), captions: n(row?.captions), toReview: n(row?.toReview) };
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
  if (options.moment) filters.push(options.moment);
  if (options.status) filters.push(eq(photos.status, options.status));
  if (options.favorite) filters.push(eq(photos.favorite, true));
  if (options.blurryBelow !== undefined) filters.push(lt(photos.sharpness, options.blurryBelow));
  if (options.duplicates) filters.push(isNotNull(photos.duplicateOf));
  if (options.loved) filters.push(eq(photos.status, "visible"), sql`${loves} > 0`);
  // A hidden photo's caption shows nowhere: nothing to approve there.
  if (options.captions) filters.push(eq(photos.captionStatus, "pending"), ne(photos.status, "hidden"));
  if (options.review) filters.push(options.review);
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

/** The same for the moments of the programme: by moment id, `none` for outside them. Empty without moments. */
export function countPhotosByMoment(eventId: string, ranges: readonly MomentRange[], options: AdminFilters): Record<string, number> {
  return countByMoment(ranges, adminFilters(eventId, { ...options, moment: undefined }));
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

/**
 * Approving a pending photo approves its waiting caption too, but only the
 * words the hosts saw: `seen` holds, per photo id, the caption their screen
 * showed. A caption the guest changed since (or one the hosts were never
 * shown) keeps waiting, under "Captions to approve". A photo shown again (the
 * undo of a hide, or "approve" on one already visible) never takes its
 * caption along. Hiding a photo leaves its caption as it is (unseen with it).
 */
export function setPhotoStatus(ids: string[], eventId: string, status: PhotoRow["status"], seen?: ReadonlyMap<string, string>): number {
  return changePhotoStatus(ids, eventId, status, seen).changed;
}

/** `setPhotoStatus`, with the ids of the photos whose caption was approved along. */
export function changePhotoStatus(ids: string[], eventId: string, status: PhotoRow["status"], seen?: ReadonlyMap<string, string>): { changed: number; captionsApproved: string[] } {
  if (ids.length === 0) return { changed: 0, captionsApproved: [] };
  // A photo hidden or sent back to review leaves the face search at once.
  if (status !== "visible") forgetPhotos(eventId, ids);
  return getDb().transaction((tx) => {
    const firstLook =
      status === "visible" && seen && seen.size > 0
        ? tx
            .select({ id: photos.id, caption: photos.caption })
            .from(photos)
            .where(and(eq(photos.eventId, eventId), inArray(photos.id, ids), eq(photos.status, "pending"), eq(photos.captionStatus, "pending")))
            .all()
            .filter((p) => p.caption !== null && seen.get(p.id) === p.caption)
            .map((p) => p.id)
        : [];
    const changed = tx
      .update(photos)
      // A photo the automatic checks set aside: the hosts decided, it leaves "To review".
      .set({ status, held: false, reviewedAt: sql`case when ${photos.held} = 1 then coalesce(${photos.reviewedAt}, ${Date.now()}) else ${photos.reviewedAt} end` })
      .where(and(eq(photos.eventId, eventId), inArray(photos.id, ids)))
      .run().changes;
    // In the same transaction as the read: no guest edit can land in between.
    const captionsApproved =
      firstLook.length > 0
        ? tx
            .update(photos)
            .set({ captionStatus: "visible" })
            .where(and(eq(photos.eventId, eventId), inArray(photos.id, firstLook), eq(photos.captionStatus, "pending")))
            .returning({ id: photos.id })
            .all()
            .map((p) => p.id)
        : [];
    return { changed, captionsApproved };
  });
}

/**
 * The guest's own caption, written, changed (`status` from the event's
 * moderation) or removed (`null`). Matched on event, photo AND guest, never on
 * a hidden photo, and never over a caption the hosts hid, removed or wrote, even a
 * moment ago (the condition is in the same statement). Undefined when nothing
 * matched. The same text again changes nothing: saving twice doesn't send an
 * approved caption back for approval.
 */
export function setGuestCaption(photo: Pick<PhotoRow, "id" | "eventId" | "guestId">, caption: string | null, status: "visible" | "pending"): PhotoRow | undefined {
  const where = and(
    eq(photos.id, photo.id),
    eq(photos.eventId, photo.eventId),
    eq(photos.guestId, photo.guestId),
    ne(photos.status, "hidden"),
    or(isNull(photos.captionStatus), ne(photos.captionStatus, "hidden")),
    eq(photos.captionByHost, false),
  );
  const db = getDb();
  if (caption !== null) {
    const same = db.select().from(photos).where(and(where, eq(photos.caption, caption))).get();
    if (same) return same;
  }
  return db
    .update(photos)
    .set(caption === null ? { caption: null, captionStatus: null } : { caption, captionStatus: status })
    .where(where)
    .returning()
    .get();
}

export type HostCaptionChange = { caption: string } | { remove: true } | { status: "hidden" | "pending" } | { status: "visible"; seen: string };

/**
 * The hosts' hand on a caption: their own text (visible at once, and the
 * guest can't change it), `remove` (gone, and the guest can't write another on
 * this photo), or hide / show the
 * guest's text, which needs a caption to act on. Showing it takes the words
 * the hosts read (`seen`): a caption the guest changed since stays as it was.
 * Undefined when nothing matched.
 */
export function setHostCaption(eventId: string, photoId: string, change: HostCaptionChange): PhotoRow | undefined {
  const where = and(eq(photos.id, photoId), eq(photos.eventId, eventId));
  if ("status" in change) {
    const text = "seen" in change ? eq(photos.caption, change.seen) : isNotNull(photos.caption);
    return getDb().update(photos).set({ captionStatus: change.status }).where(and(where, text)).returning().get();
  }
  const set = "caption" in change ? { caption: change.caption, captionStatus: "visible" as const, captionByHost: true } : { caption: null, captionStatus: "hidden" as const, captionByHost: false };
  return getDb().update(photos).set(set).where(where).returning().get();
}

export async function deletePhotos(ids: string[], eventId: string): Promise<number> {
  if (ids.length === 0) return 0;
  const deleted = getDb()
    .delete(photos)
    .where(and(eq(photos.eventId, eventId), inArray(photos.id, ids)))
    .returning({ id: photos.id })
    .all();
  forgetPhotos(eventId, deleted.map((p) => p.id));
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

/** Some photo of the event has its unframed original kept (see `photos.unframed`): the hosts' ZIP may hold originals. */
export function hasUnframedPhotos(eventId: string): boolean {
  return getDb().select({ id: photos.id }).from(photos).where(and(eq(photos.eventId, eventId), eq(photos.unframed, true))).limit(1).get() !== undefined;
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
  if (deleted) forgetPhotos(eventId, [deleted.id]);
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
