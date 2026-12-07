import { afterEach, beforeEach, describe, expect, it } from "vitest";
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

  it("windows follow the 72-hour and 90-day rule", async () => {
    const { seriesWindow } = await import("@/lib/stats");
    expect(seriesWindow(null, null)).toBeNull();
    expect(seriesWindow(T0, T0 + 72 * HOUR)).toMatchObject({ hourly: true, from: T0 });
    const long = seriesWindow(T0, T0 + 200 * DAY)!;
    expect(long.hourly).toBe(false);
    expect(long.to - long.from).toBe(90 * DAY);
  });
});
