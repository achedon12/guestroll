import "server-only";
import { and, count, countDistinct, desc, eq, gte, inArray, isNotNull, lt, ne, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { activity, events, photos } from "@/lib/db/schema";
import { usedBytesByEvent } from "@/lib/eventStorage";
import type { AdminScope } from "@/lib/policy";
import { reactionStats, type ReactionStats } from "@/lib/reactions";
import { coverageByMoment, eventMomentRanges } from "@/lib/eventMoments";

export interface Totals {
  events: number;
  photos: number;
  pending: number;
  bytes: number;
  guests: number;
  views: number;
  downloads: number;
  zips: number;
  failedUnlocks: number;
}

export interface SeriesPoint {
  bucket: string;
  uploads: number;
  views: number;
  downloads: number;
}

/** Photos (visible and pending) and the distinct guests who sent them, for one moment or one place. */
export interface Coverage<Id> {
  id: Id;
  photos: number;
  guests: number;
}

export interface Stats {
  totals: Totals;
  series: SeriesPoint[];
  topGuests: { name: string; photos: number }[];
  /** One event only: photos per challenge id (visible and pending). */
  challenges: { id: string; photos: number }[];
  /**
   * One event only: per moment of the programme, by moment id (`none`: outside
   * every moment). Only moments with photos are listed; empty without a programme.
   */
  moments: Coverage<string>[];
  /** One event only: per table QR code, by place id (`null`: sent from none). Only places with photos are listed. */
  spots: Coverage<string | null>[];
  /** One event only: guests' hearts on its visible photos, and the most loved ones. */
  reactions: ReactionStats | null;
}

const QUARTER = 15 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
/** One event: hourly buckets while its uploads span at most this long. */
export const MAX_HOURLY_SPAN = 72 * HOUR;
/** One event, beyond that: daily buckets over at most this many days, ending at the last upload. */
export const MAX_DAILY_SPAN = 90 * DAY;

/**
 * The window of one event's series. Uploads mark when the party happened:
 * views keep coming for weeks after (every visit to the album), and bucketing
 * those hour by hour made the stats tab grow without bound. So the series runs
 * from the first upload to the last: hourly when that fits in 72 hours (a
 * party, a weekend), otherwise daily over the last 90 days of uploads. Views
 * and downloads outside the window still count in the totals.
 */
export function seriesWindow(firstUpload: number | null, lastUpload: number | null): { from: number; to: number; hourly: boolean } | null {
  if (firstUpload === null || lastUpload === null) return null;
  const hourly = lastUpload - firstUpload <= MAX_HOURLY_SPAN;
  const end = lastUpload + (hourly ? HOUR : DAY);
  return { from: hourly ? firstUpload : Math.max(firstUpload, end - MAX_DAILY_SPAN), to: end, hourly };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** `2026-06-20` or `2026-06-20 21:00`, in local time (`TZ`), like SQLite's `localtime`. */
export function localBucket(ms: number, hourly: boolean, offsetMinutes = new Date(ms).getTimezoneOffset()): string {
  // Shifted by the zone's offset, the UTC fields read as local time.
  const d = new Date(ms - offsetMinutes * 60_000);
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return hourly ? `${day} ${pad(d.getUTCHours())}:00` : day;
}

function bucketize(quarters: { quarter: number; uploads: number; views: number; downloads: number }[], hourly: boolean): SeriesPoint[] {
  const points = new Map<string, SeriesPoint>();
  // Looking up the zone per row is the slow part: offsets only change on the hour (DST).
  const offsets = new Map<number, number>();
  for (const q of quarters) {
    const ms = q.quarter * QUARTER;
    const hour = Math.floor(ms / HOUR);
    let offset = offsets.get(hour);
    if (offset === undefined) offsets.set(hour, (offset = new Date(hour * HOUR).getTimezoneOffset()));
    const bucket = localBucket(ms, hourly, offset);
    const point = points.get(bucket) ?? { bucket, uploads: 0, views: 0, downloads: 0 };
    point.uploads += Number(q.uploads);
    point.views += Number(q.views);
    point.downloads += Number(q.downloads);
    points.set(bucket, point);
  }
  return [...points.values()].sort((a, b) => (a.bucket < b.bucket ? -1 : 1));
}

type ActivityTotals = Pick<Totals, "views" | "downloads" | "zips" | "failedUnlocks">;
const ACTIVITY_TTL = 30_000;
const activityCache = new Map<string, { at: number; value: unknown }>();

/**
 * Across events (a dashboard), the activity figures read every row logged (the
 * totals) or the last 30 days of them (the series): 150,000 rows and more on a
 * busy instance. They're kept 30 seconds per scope: trends, not counts anyone
 * acts on (pending photos come from `photos`, always fresh). One event reads
 * its own index range, uncached (`key` null).
 */
function remember<T>(key: string | null, compute: () => T): T {
  const hit = key === null ? undefined : activityCache.get(key);
  if (hit && Date.now() - hit.at < ACTIVITY_TTL) return hit.value as T;
  const value = compute();
  if (key !== null) {
    if (activityCache.size > 200) activityCache.clear();
    activityCache.set(key, { at: Date.now(), value });
  }
  return value;
}

/** Views, downloads, ZIPs and wrong codes in one pass over `activity`. */
function activityTotals(ids: string[] | null): ActivityTotals {
  const row = getDb()
    .select({
      views: sql<number>`coalesce(sum(case when ${activity.type} = 'view' then 1 else 0 end), 0)`,
      downloads: sql<number>`coalesce(sum(case when ${activity.type} = 'download' then 1 else 0 end), 0)`,
      zips: sql<number>`coalesce(sum(case when ${activity.type} = 'zip' then 1 else 0 end), 0)`,
      failedUnlocks: sql<number>`coalesce(sum(case when ${activity.type} = 'unlock_failed' then 1 else 0 end), 0)`,
    })
    .from(activity)
    .where(ids ? inArray(activity.eventId, ids) : undefined)
    .get();
  return { views: Number(row?.views ?? 0), downloads: Number(row?.downloads ?? 0), zips: Number(row?.zips ?? 0), failedUnlocks: Number(row?.failedUnlocks ?? 0) };
}

/**
 * One event (an id): see `seriesWindow`. Several events (an admin's scope):
 * days over the last 30 days. An organizer's dashboard only ever counts their
 * own events.
 */
export function getStats(target: string | AdminScope = { all: true }): Stats {
  const db = getDb();
  const eventId = typeof target === "string" ? target : undefined;
  const ids = typeof target === "string" ? [target] : target.all ? null : [...target.eventIds];
  // An organizer without events: `inArray` with an empty list matches nothing, which is right.
  const byEvent: SQL | undefined = ids ? inArray(photos.eventId, ids) : undefined;
  const activityScope: SQL | undefined = ids ? inArray(activity.eventId, ids) : undefined;
  // Several events (a dashboard): the activity figures are cached per scope (see `remember`).
  const scopeKey = eventId ? null : ids === null ? "*" : [...ids].sort().join(",");

  const photoTotals = db
    .select({
      photos: count(),
      pending: sql<number>`coalesce(sum(case when ${photos.status} = 'pending' then 1 else 0 end), 0)`,
      guests: countDistinct(photos.guestId),
    })
    .from(photos)
    .where(byEvent)
    .get();

  const totals: Totals = {
    events: ids ? ids.length : (db.select({ n: count() }).from(events).get()?.n ?? 0),
    photos: photoTotals?.photos ?? 0,
    pending: Number(photoTotals?.pending ?? 0),
    bytes: [...usedBytesByEvent(ids).values()].reduce((total, bytes) => total + bytes, 0),
    guests: photoTotals?.guests ?? 0,
    ...remember(scopeKey === null ? null : `totals:${scopeKey}`, () => activityTotals(ids)),
  };

  let window: { from: number; to: number | null; hourly: boolean } | null = { from: Date.now() - 30 * DAY, to: null, hourly: false };
  if (eventId) {
    const span = db
      .select({ first: sql<number | null>`min(${activity.createdAt})`, last: sql<number | null>`max(${activity.createdAt})` })
      .from(activity)
      .where(and(eq(activity.eventId, eventId), eq(activity.type, "upload")))
      .get();
    window = seriesWindow(span?.first ?? null, span?.last ?? null);
  }
  // Grouped by quarter hour in SQL (an integer division over the index), then
  // labelled in local time here: formatting every row with SQLite's
  // `localtime` cost 200 ms at 300,000 rows. Quarters keep time zones with
  // a 30 or 45 minute offset in the right hour. Both follow `TZ`.
  const series = window;
  const quarters = !series
    ? []
    : remember(scopeKey === null ? null : `series:${scopeKey}`, () =>
        db
        .select({
          // A literal divisor: bound as a parameter, the grouping ran 7 times slower.
          quarter: sql<number>`${activity.createdAt} / ${sql.raw(String(QUARTER))}`,
          uploads: sql<number>`sum(case when ${activity.type} = 'upload' then 1 else 0 end)`,
          views: sql<number>`sum(case when ${activity.type} = 'view' then 1 else 0 end)`,
          downloads: sql<number>`sum(case when ${activity.type} in ('download', 'zip') then 1 else 0 end)`,
        })
        .from(activity)
        .where(and(gte(activity.createdAt, series.from), series.to === null ? undefined : lt(activity.createdAt, series.to), activityScope))
        .groupBy(sql`1`)
        .all(),
      );
  const rows = bucketize(quarters, window?.hourly ?? false);

  const topGuests = db
    .select({ name: sql<string>`coalesce(${photos.guestName}, '')`, photos: count() })
    .from(photos)
    .where(byEvent)
    .groupBy(photos.guestId)
    .orderBy(desc(count()))
    .limit(5)
    .all();

  const challenges = eventId
    ? db
        .select({ id: sql<string>`${photos.challengeId}`, photos: count() })
        .from(photos)
        .where(and(eq(photos.eventId, eventId), isNotNull(photos.challengeId), ne(photos.status, "hidden")))
        .groupBy(photos.challengeId)
        .all()
    : [];

  // Which parts of the day and which tables have photos: hidden photos left out, like the challenges.
  const shown = eventId ? [eq(photos.eventId, eventId), ne(photos.status, "hidden")] : [];
  const event = eventId ? db.select({ moments: events.moments, timeZone: events.timeZone }).from(events).where(eq(events.id, eventId)).get() : undefined;
  const moments = event ? coverageByMoment(eventMomentRanges(event), shown) : [];
  const spots = eventId
    ? db
        .select({ id: photos.spotId, photos: count(), guests: countDistinct(photos.guestId) })
        .from(photos)
        .where(and(...shown))
        .groupBy(photos.spotId)
        .all()
    : [];

  return { totals, series: rows, topGuests, challenges, moments, spots, reactions: eventId ? reactionStats(eventId) : null };
}
