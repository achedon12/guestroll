import "server-only";
import { and, count, countDistinct, eq, isNotNull, sql, type SQL } from "drizzle-orm";
import { config } from "@/lib/config";
import { getDb } from "@/lib/db/client";
import { events, photos, type EventRow, type PhotoRow } from "@/lib/db/schema";
import { resolveTakenAt } from "@/lib/exifDate";
import { isTimeZone, momentAt, momentRanges, NO_MOMENT, readMoments, shotTime, type Moment, type MomentRange } from "@/lib/moments";
import { slugify } from "@/lib/security/ids";

/**
 * Moments are worked out when asked, never stored on photos: a photo keeps the
 * time it was taken (a fact), and which moment that falls in follows the
 * programme as it is now. Changing the programme changes nothing to store and
 * can't leave photos sorted by an older one; a filter is a time range, which
 * SQLite reads on the event's photos as fast as a column would.
 */

/** The zone the event's programme is read in: its own, or the instance's `TZ`. */
export function eventTimeZone(event: Pick<EventRow, "timeZone">): string {
  return event.timeZone && isTimeZone(event.timeZone) ? event.timeZone : isTimeZone(config.timeZone) ? config.timeZone : "UTC";
}

export function eventMoments(event: Pick<EventRow, "moments">): Moment[] {
  return readMoments(event.moments);
}

export function eventMomentRanges(event: Pick<EventRow, "moments" | "timeZone">): MomentRange[] {
  return momentRanges(readMoments(event.moments), eventTimeZone(event));
}

/** The photo's time as SQL: the EXIF date it trusted, or the upload. */
export const shotColumn = sql`coalesce(${photos.takenAt}, ${photos.createdAt})`;

function inRange(r: MomentRange, column: SQL): SQL {
  return sql`(${column} >= ${r.from} and ${column} < ${r.to})`;
}

/**
 * The photos of one moment (`NO_MOMENT`: of none), as a condition; with `column`,
 * other rows by their own time (guestbook messages, by when they were written). Undefined
 * when there is nothing to filter: no value, or an event without moments. An
 * unknown id matches nothing (a moment removed while the page was open).
 */
export function momentCondition(ranges: readonly MomentRange[], momentId: string | undefined, column: SQL = shotColumn): SQL | undefined {
  if (!momentId || ranges.length === 0) return undefined;
  if (momentId === NO_MOMENT) return sql`not (${sql.join(ranges.map((r) => inRange(r, column)), sql` or `)})`;
  const range = ranges.find((r) => r.id === momentId);
  return range ? inRange(range, column) : sql`0`;
}

/** The fields a new photo gets from the date it says it was taken (see `resolveTakenAt`). */
export function takenFields(event: Pick<EventRow, "timeZone">, exifDate: unknown, uploadedAt = Date.now()): Pick<PhotoRow, "takenAt" | "takenLocal"> {
  return resolveTakenAt(exifDate, uploadedAt, eventTimeZone(event)) ?? { takenAt: null, takenLocal: null };
}

/** The moment id a photo falls in, as SQL (`none` outside every moment). Needs at least one range. */
function momentBucket(ranges: readonly MomentRange[]): SQL<string> {
  const cases = sql.join(
    ranges.map((r) => sql`when ${shotColumn} >= ${r.from} and ${shotColumn} < ${r.to} then ${r.id}`),
    sql` `,
  );
  return sql<string>`case ${cases} else ${NO_MOMENT} end`;
}

/** Photos per moment id (`none` for those outside every moment) among `filters`. Empty without moments. */
export function countByMoment(ranges: readonly MomentRange[], filters: SQL[]): Record<string, number> {
  if (ranges.length === 0) return {};
  const bucket = momentBucket(ranges);
  const rows = getDb()
    .select({ moment: bucket, n: count() })
    .from(photos)
    .where(and(...filters))
    .groupBy(bucket)
    .all();
  return Object.fromEntries(rows.map((r) => [r.moment, r.n]));
}

/** Photos and distinct guests per moment id (`none` outside every moment) among `filters`. Empty without moments. */
export function coverageByMoment(ranges: readonly MomentRange[], filters: SQL[]): { id: string; photos: number; guests: number }[] {
  if (ranges.length === 0) return [];
  const bucket = momentBucket(ranges);
  return getDb()
    .select({ id: bucket, photos: count(), guests: countDistinct(photos.guestId) })
    .from(photos)
    .where(and(...filters))
    .groupBy(bucket)
    .all();
}

/** The programme as the hosts' editor shows it, with the photos each moment holds now. */
export function momentsStateFor(event: EventRow) {
  const ranges = eventMomentRanges(event);
  return {
    moments: eventMoments(event),
    timeZone: event.timeZone,
    effectiveTimeZone: eventTimeZone(event),
    instanceTimeZone: config.timeZone,
    counts: countByMoment(ranges, [eq(photos.eventId, event.id)]),
  };
}

/**
 * Saves the programme and its zone. A new zone reads again the EXIF dates
 * that had none of their own: a camera's clock shows the time where it is.
 */
export function saveMoments(event: EventRow, moments: Moment[], timeZone: string | null): EventRow {
  const db = getDb();
  return db.transaction((tx) => {
    const row = tx.update(events).set({ moments: JSON.stringify(moments), timeZone }).where(eq(events.id, event.id)).returning().get();
    if (eventTimeZone(row) !== eventTimeZone(event)) {
      const floating = tx
        .select({ id: photos.id, takenLocal: photos.takenLocal, createdAt: photos.createdAt })
        .from(photos)
        .where(and(eq(photos.eventId, event.id), isNotNull(photos.takenLocal)))
        .all();
      for (const p of floating) {
        const taken = resolveTakenAt(p.takenLocal, p.createdAt, eventTimeZone(row));
        // Unbelievable in the new zone (later than its upload): the upload time stands in, the date as written stays.
        tx.update(photos).set({ takenAt: taken?.takenAt ?? null }).where(eq(photos.id, p.id)).run();
      }
    }
    return row;
  });
}

/** Moment id → folder name in a ZIP (`01-ceremony`), and `null` for the photos of none. */
export type MomentFolders = { folderOf: (photo: Pick<PhotoRow, "takenAt" | "createdAt">) => string };

export function momentFolders(ranges: readonly MomentRange[], none: string): MomentFolders {
  const width = Math.max(String(ranges.length).length, 2);
  const names = new Map(ranges.map((r, i) => [r.id, `${String(i + 1).padStart(width, "0")}-${slugify(r.label) || "moment"}`]));
  const other = slugify(none) || "other";
  return { folderOf: (photo) => names.get(momentAt(ranges, shotTime(photo))?.id ?? "") ?? other };
}
