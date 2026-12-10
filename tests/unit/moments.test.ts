import { describe, expect, it } from "vitest";
import { instantToLocal, isTimeZone, MAX_MOMENTS, momentAt, momentRanges, OPEN_MOMENT_MS, parseMoments, readMoments, shotTime, zonedToInstant, type Moment } from "@/lib/moments";

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const H = 3_600_000;

describe("time zones", () => {
  it("reads a wall-clock time in the event's zone, summer and winter", () => {
    expect(iso(zonedToInstant("2026-06-20T15:00", "Europe/Paris"))).toBe("2026-06-20T13:00:00.000Z");
    expect(iso(zonedToInstant("2026-12-20T15:00", "Europe/Paris"))).toBe("2026-12-20T14:00:00.000Z");
    expect(iso(zonedToInstant("2026-06-20T15:00", "America/New_York"))).toBe("2026-06-20T19:00:00.000Z");
    expect(iso(zonedToInstant("2026-06-20T15:00", "Asia/Kolkata"))).toBe("2026-06-20T09:30:00.000Z");
    expect(iso(zonedToInstant("2026-06-20T15:00:30", "UTC"))).toBe("2026-06-20T15:00:30.000Z");
    // Past midnight in Sydney is still the day before in UTC.
    expect(iso(zonedToInstant("2026-01-01T00:30", "Australia/Sydney"))).toBe("2025-12-31T13:30:00.000Z");
  });

  it("reads a time the clocks skip as the hour after, and one they repeat as its first time", () => {
    // Paris, 29 March 2026: 02:00 becomes 03:00.
    expect(iso(zonedToInstant("2026-03-29T02:30", "Europe/Paris"))).toBe("2026-03-29T01:30:00.000Z");
    expect(instantToLocal(zonedToInstant("2026-03-29T02:30", "Europe/Paris")!, "Europe/Paris")).toBe("2026-03-29T03:30");
    // New York, 8 March 2026: the same gap, west of Greenwich.
    expect(instantToLocal(zonedToInstant("2026-03-08T02:30", "America/New_York")!, "America/New_York")).toBe("2026-03-08T03:30");
    // Paris, 25 October 2026: 02:30 happens twice; the first is still summer time.
    expect(iso(zonedToInstant("2026-10-25T02:30", "Europe/Paris"))).toBe("2026-10-25T00:30:00.000Z");
    expect(iso(zonedToInstant("2026-11-01T01:30", "America/New_York"))).toBe("2026-11-01T05:30:00.000Z");
  });

  it("refuses what isn't a date", () => {
    expect(zonedToInstant("2026-02-31T10:00", "UTC")).toBeNull();
    expect(zonedToInstant("2026-06-20 15:00", "UTC")).toBeNull();
    expect(zonedToInstant("2026-06-20T25:00", "UTC")).toBeNull();
    expect(isTimeZone("Europe/Paris")).toBe(true);
    expect(isTimeZone("Mars/Olympus")).toBe(false);
    expect(isTimeZone("")).toBe(false);
  });
});

describe("the programme", () => {
  it("keeps ids, sorts by start, and rolls an end before its start to the next day", () => {
    const res = parseMoments([
      { id: "dinner23", label: " Dinner ", start: "2026-06-20T20:00" },
      { label: "Party", start: "2026-06-20T23:00", end: "03:00" },
      { label: "Ceremony", start: "2026-06-20T15:00", end: "2026-06-20T16:30" },
    ]);
    if (!res.ok) throw new Error(res.error);
    expect(res.value.map((m) => m.label)).toEqual(["Ceremony", "Dinner", "Party"]);
    expect(res.value[1].id).toBe("dinner23");
    expect(res.value[0].id).toMatch(/^[a-z0-9]{8}$/);
    expect(res.value[2].end).toBe("2026-06-21T03:00");
    expect(res.value[0].end).toBe("2026-06-20T16:30");
  });

  it("refuses a nameless, undated or week-long moment, and too many", () => {
    expect(parseMoments([{ label: "", start: "2026-06-20T15:00" }]).ok).toBe(false);
    expect(parseMoments([{ label: "Dinner", start: "tonight" }]).ok).toBe(false);
    expect(parseMoments([{ label: "Dinner", start: "2026-06-20T20:00", end: "later" }]).ok).toBe(false);
    expect(parseMoments([{ label: "Holiday", start: "2026-06-20T20:00", end: "2026-07-20T20:00" }]).ok).toBe(false);
    expect(parseMoments([{ label: "x".repeat(41), start: "2026-06-20T20:00" }]).ok).toBe(false);
    expect(parseMoments(Array.from({ length: MAX_MOMENTS + 1 }, (_, i) => ({ label: `M${i}`, start: "2026-06-20T20:00" }))).ok).toBe(false);
    expect(parseMoments("nope").ok).toBe(false);
    expect(parseMoments([]).ok).toBe(true);
  });

  it("reads broken JSON as no programme", () => {
    expect(readMoments("{oops")).toEqual([]);
    expect(readMoments('[{"id":"a","label":"b","start":"bad","end":null}]')).toEqual([]);
    expect(readMoments('[{"id":"a","label":"b","start":"2026-06-20T15:00","end":null}]')).toHaveLength(1);
  });
});

describe("sorting photos into moments", () => {
  const programme: Moment[] = [
    { id: "ceremony", label: "Ceremony", start: "2026-06-20T15:00", end: "2026-06-20T16:00" },
    { id: "cocktail", label: "Cocktail", start: "2026-06-20T17:00", end: null },
    { id: "dinner00", label: "Dinner", start: "2026-06-20T20:00", end: "2026-06-20T23:30" },
    { id: "party000", label: "Party", start: "2026-06-20T23:00", end: null },
  ];
  const ranges = momentRanges(programme, "Europe/Paris");
  const at = (local: string) => momentAt(ranges, zonedToInstant(local, "Europe/Paris")!)?.label ?? null;

  it("follows the programme in the event's zone", () => {
    expect(at("2026-06-20T14:59")).toBeNull();
    expect(at("2026-06-20T15:00")).toBe("Ceremony");
    // Between the ceremony's end and the cocktail: no moment.
    expect(at("2026-06-20T16:30")).toBeNull();
    // Without an end, until the next one starts.
    expect(at("2026-06-20T19:59")).toBe("Cocktail");
    // An end past the next start: the next one wins.
    expect(at("2026-06-20T23:15")).toBe("Party");
    // The last one, open, past midnight, for twelve hours at most.
    expect(at("2026-06-21T03:00")).toBe("Party");
    expect(at("2026-06-21T10:59")).toBe("Party");
    expect(at("2026-06-21T11:00")).toBeNull();
    expect(ranges[3].to - ranges[3].from).toBe(OPEN_MOMENT_MS);
  });

  it("moves with the zone: the same programme elsewhere is another instant", () => {
    const ny = momentRanges(programme, "America/New_York");
    expect(ny[0].from - ranges[0].from).toBe(6 * H);
  });

  it("uses the photo's own date when it has one", () => {
    expect(shotTime({ takenAt: 5, createdAt: 9 })).toBe(5);
    expect(shotTime({ takenAt: null, createdAt: 9 })).toBe(9);
  });
});
