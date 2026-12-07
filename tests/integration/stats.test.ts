import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => (env = await freshEnv()));
afterEach(() => env.cleanup());

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.UTC(2026, 5, 20, 18);

/** Activity rows at the given times (ms), written straight to the table. */
async function seed(rows: { type: "upload" | "view" | "download"; at: number }[]) {
  const events = await import("@/lib/events");
  const { getDb } = await import("@/lib/db/client");
  const { activity } = await import("@/lib/db/schema");
  const event = events.createEvent({ name: "Stats" });
  getDb()
    .insert(activity)
    .values(rows.map((r) => ({ type: r.type, eventId: event.id, guestId: null, createdAt: r.at })))
    .run();
  return event.id;
}

describe("event stats series", () => {
  it("buckets a one-night party by the hour, and leaves later views out of the series", async () => {
    const { getStats } = await import("@/lib/stats");
    const uploads = Array.from({ length: 30 }, (_, i) => ({ type: "upload" as const, at: T0 + i * 6 * 60 * 1000 })); // 3 hours
    const views = Array.from({ length: 60 }, (_, d) => ({ type: "view" as const, at: T0 + d * DAY }));
    const s = getStats(await seed([...uploads, ...views]));
    expect(s.series.length).toBeGreaterThan(1);
    expect(s.series.length).toBeLessThanOrEqual(72);
    expect(s.series.every((p) => /^\d{4}-\d{2}-\d{2} \d{2}:00$/.test(p.bucket))).toBe(true);
    expect(s.series.reduce((n, p) => n + p.uploads, 0)).toBe(30);
    // Totals still count every view.
    expect(s.totals.views).toBe(60);
  });

  it("switches to days when uploads span more than 72 hours, at most 90 of them", async () => {
    const { getStats } = await import("@/lib/stats");
    const uploads = Array.from({ length: 120 }, (_, d) => ({ type: "upload" as const, at: T0 + d * DAY }));
    const s = getStats(await seed(uploads));
    expect(s.series.every((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.bucket))).toBe(true);
    expect(s.series.length).toBeLessThanOrEqual(91);
    expect(s.series.length).toBeGreaterThanOrEqual(89);
  });

  it("has no series before the first upload", async () => {
    const { getStats } = await import("@/lib/stats");
    const s = getStats(await seed([{ type: "view", at: T0 }]));
    expect(s.series).toEqual([]);
    expect(s.totals.views).toBe(1);
  });

  it("labels buckets in local time, like SQLite's localtime", async () => {
    const { localBucket } = await import("@/lib/stats");
    const d = new Date(2026, 5, 20, 23, 50);
    expect(localBucket(d.getTime(), true)).toBe("2026-06-20 23:00");
    expect(localBucket(d.getTime(), false)).toBe("2026-06-20");
  });

  it("agrees with SQLite's localtime in a zone with a half-hour offset", async () => {
    vi.stubEnv("TZ", "Asia/Kolkata");
    const { localBucket } = await import("@/lib/stats");
    const { getDb } = await import("@/lib/db/client");
    const { sql } = await import("drizzle-orm");
    // 18:45 UTC is 00:15 the next day in India.
    const at = Date.UTC(2026, 5, 20, 18, 45);
    const [row] = getDb().all<{ b: string }>(sql`select strftime('%Y-%m-%d %H:00', ${at} / 1000, 'unixepoch', 'localtime') b`);
    expect(localBucket(at, true)).toBe(row!.b);
    expect(localBucket(at, true)).toBe("2026-06-21 00:00");
  });

  it("windows follow the 72-hour and 90-day rule", async () => {
    const { seriesWindow } = await import("@/lib/stats");
    expect(seriesWindow(null, null)).toBeNull();
    expect(seriesWindow(T0, T0 + 72 * HOUR)).toMatchObject({ hourly: true, from: T0 });
    const long = seriesWindow(T0, T0 + 200 * DAY)!;
    expect(long.hourly).toBe(false);
    expect(long.to - long.from).toBe(90 * DAY);
  });
});

describe("dashboard totals", () => {
  it("counts each kind of activity once, over the scope, and an organizer sees only their events", async () => {
    const events = await import("@/lib/events");
    const activity = await import("@/lib/activity");
    const { getStats } = await import("@/lib/stats");
    const [a, b] = [events.createEvent({ name: "A" }), events.createEvent({ name: "B" })];
    for (const [type, n] of [["view", 5], ["download", 2], ["zip", 1], ["unlock_failed", 3], ["upload", 4]] as const) {
      for (let i = 0; i < n; i++) activity.track(type, a.id);
    }
    activity.track("view", b.id);
    activity.track("login_failed", null);
    expect(getStats({ all: true }).totals).toMatchObject({ events: 2, views: 6, downloads: 2, zips: 1, failedUnlocks: 3 });
    expect(getStats({ all: false, eventIds: [b.id] }).totals).toMatchObject({ events: 1, views: 1, downloads: 0, zips: 0, failedUnlocks: 0 });
    expect(getStats({ all: false, eventIds: [] }).totals).toMatchObject({ events: 0, views: 0, photos: 0 });
    // The 30-day series counts the same uploads.
    expect(getStats({ all: true }).series.reduce((n, p) => n + p.uploads, 0)).toBe(4);
  });

  it("a fresh database has the time index the dashboard series reads", async () => {
    const { getDb } = await import("@/lib/db/client");
    const { sql } = await import("drizzle-orm");
    const indexes = getDb()
      .all<{ name: string }>(sql`PRAGMA index_list(activity)`)
      .map((r) => r.name);
    expect(indexes).toContain("activity_created_idx");
  });
});
