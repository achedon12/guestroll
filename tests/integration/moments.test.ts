import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => (env = await freshEnv({ TZ: "UTC" })));
afterEach(() => env.cleanup());

const at = (iso: string) => Date.parse(iso);

async function setup() {
  const events = await import("@/lib/events");
  const photos = await import("@/lib/photos");
  const moments = await import("@/lib/eventMoments");
  const { NO_MOMENT, parseMoments } = await import("@/lib/moments");
  const event = events.createEvent({ name: "Wedding" });
  const photo = (createdAt: string, taken?: { takenAt: number | null; takenLocal: string | null }, status: "visible" | "hidden" = "visible") => {
    const row = photos.insertPhoto({ id: crypto.randomUUID(), eventId: event.id, guestId: "g", guestName: null, width: 4, height: 3, bytes: 1, status, ...taken });
    return { ...row, createdAt: at(createdAt) };
  };
  const { getDb } = await import("@/lib/db/client");
  const schema = await import("@/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  /** Inserted rows get `now`: set the upload time the test wants. */
  const uploaded = (row: { id: string; createdAt: number }) => getDb().update(schema.photos).set({ createdAt: row.createdAt }).where(eq(schema.photos.id, row.id)).run();
  const programme = () => {
    const parsed = parseMoments([
      { id: "ceremony", label: "Ceremony", start: "2026-06-20T15:00", end: "2026-06-20T16:00" },
      { id: "dinner00", label: "Dinner", start: "2026-06-20T20:00" },
    ]);
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.value;
  };
  return { events, photos, moments, event, photo, uploaded, programme, NO_MOMENT, getDb, schema, eq };
}

describe("moments of an event", () => {
  it("filters and counts photos by moment, by when they were taken, in the event's zone", async () => {
    const { events, photos, moments, event, photo, uploaded, programme, NO_MOMENT } = await setup();
    // Taken at the ceremony (15:30 in Paris), sent during dinner: the ceremony's.
    const late = photo("2026-06-20T19:00:00Z", { takenAt: at("2026-06-20T13:30:00Z"), takenLocal: null });
    // No date of its own: when it was sent, 20:30 in Paris.
    const dinner = photo("2026-06-20T18:30:00Z");
    // Between the ceremony and dinner: none.
    const between = photo("2026-06-20T15:00:00Z");
    for (const p of [late, dinner, between]) uploaded(p);

    const saved = moments.saveMoments(events.getEventById(event.id)!, programme(), "Europe/Paris");
    const ranges = moments.eventMomentRanges(saved);
    const list = (id: string) => photos.listPhotos(saved, "album", { moment: moments.momentCondition(ranges, id) }).map((p) => p.id);
    expect(list("ceremony")).toEqual([late.id]);
    expect(list("dinner00")).toEqual([dinner.id]);
    expect(list(NO_MOMENT)).toEqual([between.id]);
    // A moment removed meanwhile matches nothing, rather than everything.
    expect(list("gone1234")).toEqual([]);
    expect(photos.countPhotosByMoment(saved.id, ranges, {})).toEqual({ ceremony: 1, dinner00: 1, [NO_MOMENT]: 1 });
    expect(photos.countPhotosByFilter(saved.id, 0, { moment: moments.momentCondition(ranges, "dinner00") }).all).toBe(1);
    expect(moments.momentsStateFor(saved).counts).toEqual({ ceremony: 1, dinner00: 1, [NO_MOMENT]: 1 });

    // Guestbook messages, by when they were written.
    const messages = await import("@/lib/messages");
    const schema = await import("@/lib/db/schema");
    const { getDb } = await import("@/lib/db/client");
    const { eq, sql } = await import("drizzle-orm");
    const note = messages.insertMessage({ id: crypto.randomUUID(), eventId: saved.id, guestId: "g", guestName: null, text: "Bravo", audioExt: null, audioBytes: null, audioSeconds: null, status: "visible" });
    getDb().update(schema.messages).set({ createdAt: at("2026-06-20T13:15:00Z") }).where(eq(schema.messages.id, note.id)).run();
    const notes = (id: string) => messages.listMessages(saved, "book", { moment: moments.momentCondition(ranges, id, sql`${schema.messages.createdAt}`) }).map((m) => m.id);
    expect(notes("ceremony")).toEqual([note.id]);
    expect(notes("dinner00")).toEqual([]);

    // Editing the programme sorts them again at once: nothing was stored on the photos.
    const longer = programme().map((m) => (m.id === "ceremony" ? { ...m, end: "2026-06-20T17:30" } : m));
    const edited = moments.saveMoments(saved, longer, "Europe/Paris");
    expect(photos.listPhotos(edited, "album", { moment: moments.momentCondition(moments.eventMomentRanges(edited), "ceremony") }).map((p) => p.id).sort()).toEqual([late.id, between.id].sort());

    // Without a programme, no filter at all.
    const cleared = moments.saveMoments(edited, [], null);
    expect(moments.momentCondition(moments.eventMomentRanges(cleared), "ceremony")).toBeUndefined();
    expect(photos.countPhotosByMoment(cleared.id, [], {})).toEqual({});
  });

  it("reads EXIF dates without an offset again when the event's zone changes", async () => {
    const { events, moments, event, getDb, schema, eq } = await setup();
    const upload = at("2026-06-20T22:00:00Z");
    const fields = moments.takenFields(events.getEventById(event.id)!, "2026-06-20T15:30:00", upload);
    // Read in the instance's zone (UTC here) at first.
    expect(fields).toEqual({ takenAt: at("2026-06-20T15:30:00Z"), takenLocal: "2026-06-20T15:30:00" });
    const exact = moments.takenFields(events.getEventById(event.id)!, "2026-06-20T15:30:00+02:00", upload);
    const photos = await import("@/lib/photos");
    const floating = photos.insertPhoto({ id: crypto.randomUUID(), eventId: event.id, guestId: "g", guestName: null, width: 1, height: 1, bytes: 1, status: "visible", ...fields });
    const fixed = photos.insertPhoto({ id: crypto.randomUUID(), eventId: event.id, guestId: "g", guestName: null, width: 1, height: 1, bytes: 1, status: "visible", ...exact });
    getDb().update(schema.photos).set({ createdAt: upload }).run();

    moments.saveMoments(events.getEventById(event.id)!, [], "America/New_York");
    const read = (id: string) => getDb().select().from(schema.photos).where(eq(schema.photos.id, id)).get()!.takenAt;
    expect(read(floating.id)).toBe(at("2026-06-20T19:30:00Z"));
    // A date with its own offset is an instant: no zone changes it.
    expect(read(fixed.id)).toBe(at("2026-06-20T13:30:00Z"));
    // In a zone where it would come after the upload, it isn't believed: the upload time stands in.
    moments.saveMoments(events.getEventById(event.id)!, [], "Pacific/Honolulu");
    expect(read(floating.id)).toBeNull();
  });

  it("puts the ZIP in one folder per moment, and the others apart", async () => {
    const { moments } = await import("@/lib/eventMoments").then((m) => ({ moments: m }));
    const { momentRanges } = await import("@/lib/moments");
    const ranges = momentRanges(
      [
        { id: "a1234567", label: "Cérémonie", start: "2026-06-20T15:00", end: null },
        { id: "b1234567", label: "Dîner", start: "2026-06-20T20:00", end: null },
      ],
      "UTC",
    );
    const folders = moments.momentFolders(ranges, "Autres moments");
    expect(folders.folderOf({ takenAt: null, createdAt: at("2026-06-20T15:30:00Z") })).toBe("01-ceremonie");
    expect(folders.folderOf({ takenAt: at("2026-06-20T21:00:00Z"), createdAt: at("2026-06-21T15:30:00Z") })).toBe("02-diner");
    expect(folders.folderOf({ takenAt: null, createdAt: at("2026-06-20T09:00:00Z") })).toBe("autres-moments");
  });
});
