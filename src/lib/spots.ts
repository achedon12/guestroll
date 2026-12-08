import "server-only";
import { and, asc, count, eq, inArray, isNull, max, ne, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { getDb } from "@/lib/db/client";
import { photos, spots, type EventRow, type SpotRow } from "@/lib/db/schema";
import type { GuestSession } from "@/lib/auth/session";
import { isBooth } from "@/lib/booth";
import { NO_SPOT } from "@/lib/constants";
import { randomToken } from "@/lib/security/ids";

export const MAX_SPOTS = 100;
export const MAX_LABEL = 40;
/** 10 characters over 31 symbols, about 50 bits: no code is found by trying. */
export const SPOT_ID = /^[a-z0-9]{10}$/;
/**
 * Events whose place a guest's cookie remembers: the most recent ones. With the
 * 50 events it may hold the access of, the cookie stays under the 4 KB browsers
 * accept (see the guest session test).
 */
export const REMEMBERED_EVENTS = 10;

export interface SpotDto {
  id: string;
  label: string;
  /** Photos sent from it, hidden ones left out (like the challenges' counts). */
  photos: number;
}

export function parseSpotLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const label = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return label.length >= 1 && label.length <= MAX_LABEL ? label : null;
}

/** The order the hosts gave, then the oldest first (places made before positions existed tie at 0). */
const ordered = [asc(spots.position), asc(spots.createdAt), asc(spots.id)];

export function listSpots(eventId: string): SpotDto[] {
  const counts = countBySpot(eventId);
  return getDb()
    .select()
    .from(spots)
    .where(eq(spots.eventId, eventId))
    .orderBy(...ordered)
    .all()
    .map((s) => ({ id: s.id, label: s.label, photos: counts.get(s.id) ?? 0 }));
}

/** Photos per place id (`null`: from no place), hidden ones left out. */
function countBySpot(eventId: string): Map<string | null, number> {
  return new Map(
    getDb()
      .select({ spotId: photos.spotId, n: count() })
      .from(photos)
      .where(and(eq(photos.eventId, eventId), ne(photos.status, "hidden")))
      .groupBy(photos.spotId)
      .all()
      .map((r) => [r.spotId, r.n]),
  );
}

/** Photos sent from no place, hidden ones left out: the "No place" line of the filter and the stats. */
export function countUnplaced(eventId: string): number {
  return countBySpot(eventId).get(null) ?? 0;
}

/** The spot only if it belongs to this event: an id from another event's QR code is ignored. */
export function getSpot(eventId: string, id: unknown): SpotRow | undefined {
  if (typeof id !== "string" || !SPOT_ID.test(id)) return undefined;
  return getDb().select().from(spots).where(and(eq(spots.id, id), eq(spots.eventId, eventId))).get();
}

export function countSpots(eventId: string): number {
  return getDb().select({ n: count() }).from(spots).where(eq(spots.eventId, eventId)).get()?.n ?? 0;
}

function nextPosition(eventId: string): number {
  const last = getDb().select({ p: max(spots.position) }).from(spots).where(eq(spots.eventId, eventId)).get()?.p;
  return last === null || last === undefined ? 0 : last + 1;
}

export class TooManySpots extends Error {
  constructor() {
    super(`At most ${MAX_SPOTS} places per event`);
  }
}

export function createSpot(eventId: string, label: string): SpotRow {
  return createSpots(eventId, [label])[0];
}

/**
 * Places added at the end of the list, in this order ("Table 1" to "Table 12"
 * at once). Each gets a fresh random code; the primary key keeps them unique.
 * Throws `TooManySpots` past `MAX_SPOTS`, checked in the same transaction as
 * the insert, so two requests at once can't both squeeze in.
 */
export function createSpots(eventId: string, labels: string[]): SpotRow[] {
  if (labels.length === 0) return [];
  return getDb().transaction(() => {
    if (countSpots(eventId) + labels.length > MAX_SPOTS) throw new TooManySpots();
    const first = nextPosition(eventId);
    return getDb()
      .insert(spots)
      .values(labels.map((label, i) => ({ id: randomToken(10), eventId, label, position: first + i })))
      .returning()
      .all()
      .sort((a, b) => a.position - b.position);
  });
}

export function renameSpot(eventId: string, id: string, label: string): SpotRow | undefined {
  return getDb().update(spots).set({ label }).where(and(eq(spots.id, id), eq(spots.eventId, eventId))).returning().get();
}

/**
 * Puts the places in this order. Ids of other events or unknown ones are
 * ignored, and places left out (one a co-host just added) keep their order
 * after the listed ones: a list a little out of date never loses a place.
 */
export function reorderSpots(eventId: string, ids: string[]): void {
  getDb().transaction(() => {
    const current = getDb().select({ id: spots.id }).from(spots).where(eq(spots.eventId, eventId)).orderBy(...ordered).all().map((s) => s.id);
    const known = new Set(current);
    const listed = [...new Set(ids.filter((id) => known.has(id)))];
    const rest = current.filter((id) => !listed.includes(id));
    for (const [position, id] of [...listed, ...rest].entries()) {
      getDb().update(spots).set({ position }).where(and(eq(spots.id, id), eq(spots.eventId, eventId))).run();
    }
  });
}

/** Its photos and guestbook messages stay, with no place (the foreign keys set them to null). */
export function deleteSpot(eventId: string, id: string): boolean {
  return getDb().delete(spots).where(and(eq(spots.id, id), eq(spots.eventId, eventId))).run().changes > 0;
}

/** For a duplicated event: the same places in the same order, new codes (the old ones keep pointing at the old event). */
export function copySpots(fromEventId: string, toEventId: string): void {
  const labels = getDb().select({ label: spots.label }).from(spots).where(eq(spots.eventId, fromEventId)).orderBy(...ordered).all();
  if (labels.length) getDb().insert(spots).values(labels.map((s, position) => ({ id: randomToken(10), eventId: toEventId, label: s.label, position }))).run();
}

/** The labels of these place ids, for a caption (the wall, the guestbook): ids of other events are left out. */
export function spotLabels(eventId: string, ids: readonly (string | null)[]): Map<string, string> {
  const wanted = [...new Set(ids.filter((id): id is string => typeof id === "string"))];
  if (wanted.length === 0) return new Map();
  return new Map(
    getDb()
      .select({ id: spots.id, label: spots.label })
      .from(spots)
      .where(and(eq(spots.eventId, eventId), inArray(spots.id, wanted)))
      .all()
      .map((s) => [s.id, s.label]),
  );
}

/** The SQL filter of `?spot=` on a table with a `spot_id` column: a place id, or `none` for no place. */
export function spotCondition(column: SQLiteColumn, spotId: string | undefined): SQL | undefined {
  if (!spotId) return undefined;
  return spotId === NO_SPOT ? isNull(column) : eq(column, spotId);
}

/** The place ids a guest's cookie remembers, most recent last; anything else read as none. */
function remembered(session: Pick<GuestSession, "spots">): string[] {
  return Array.isArray(session.spots) ? session.spots.filter((id): id is string => typeof id === "string" && SPOT_ID.test(id)) : [];
}

/**
 * The place a guest is at: the code they just scanned (`at`) when it is one
 * of this event's, otherwise the last one their cookie remembers among this
 * event's places that still exist. Unknown or deleted codes mean no place,
 * never an error: the photo matters more than its tag.
 */
export function currentSpot(eventId: string, at: unknown, session: Pick<GuestSession, "spots">): SpotRow | undefined {
  const scanned = getSpot(eventId, at);
  if (scanned) return scanned;
  const ids = remembered(session);
  if (ids.length === 0) return undefined;
  const mine = new Map(
    getDb()
      .select()
      .from(spots)
      .where(and(eq(spots.eventId, eventId), inArray(spots.id, ids)))
      .all()
      .map((s) => [s.id, s]),
  );
  for (let i = ids.length - 1; i >= 0; i--) if (mine.has(ids[i])) return mine.get(ids[i]);
  return undefined;
}

/**
 * The place a guest's photo, video or message is recorded with (`currentSpot`).
 * None for the photo booth: it stands where the hosts put it and serves the
 * whole room, so a table its tablet once scanned says nothing about its photos.
 */
export function uploadSpotId(event: Pick<EventRow, "id" | "boothKey">, at: unknown, session: GuestSession): string | null {
  if (isBooth(event, session)) return null;
  // A code sent with the upload but no longer valid (a photo queued at a table
  // deleted since) means no place, not the place the cookie remembers.
  if (at !== undefined && at !== null && at !== "") return getSpot(event.id, at)?.id ?? null;
  return currentSpot(event.id, at, session)?.id ?? null;
}

/**
 * Remembers the place in the guest's cookie (the caller saves the session).
 * The cookie holds place ids only, which belong to one event each: a new event
 * link keeps them, and they cost a few bytes. One place per event, for the
 * `REMEMBERED_EVENTS` most recent events whose access the cookie still holds;
 * places deleted since are dropped too.
 */
export function rememberSpot(session: GuestSession, eventId: string, spotId: string): void {
  const ids = remembered(session).filter((id) => id !== spotId);
  const unlocked = new Set(session.unlocked);
  const owners = new Map(
    ids.length === 0
      ? []
      : getDb()
          .select({ id: spots.id, eventId: spots.eventId })
          .from(spots)
          .where(inArray(spots.id, ids))
          .all()
          .map((s) => [s.id, s.eventId]),
  );
  const kept = ids.filter((id) => {
    const owner = owners.get(id);
    return owner !== undefined && owner !== eventId && unlocked.has(owner);
  });
  session.spots = [...kept.slice(-(REMEMBERED_EVENTS - 1)), spotId];
}
