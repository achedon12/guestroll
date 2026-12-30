import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => (env = await freshEnv()));
afterEach(() => env.cleanup());

/** Three events, oldest first: photos only, a big voice note next to a photo, nothing. */
async function setup() {
  const events = await import("@/lib/events");
  const { insertPhoto } = await import("@/lib/photos");
  const { insertMessage } = await import("@/lib/messages");
  const { getDb } = await import("@/lib/db/client");
  const schema = await import("@/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  const add = (name: string, createdAt: number) => {
    const { id } = events.createEvent({ name });
    getDb().update(schema.events).set({ createdAt }).where(eq(schema.events.id, id)).run();
    return id;
  };
  const photo = (eventId: string, bytes: number, status: "visible" | "pending" = "visible") =>
    insertPhoto({ id: crypto.randomUUID(), eventId, guestId: "g", guestName: null, width: 1, height: 1, bytes, status });
  const ids = { photos: add("Photos", 1_000), voice: add("Voice", 2_000), empty: add("Empty", 3_000) };
  photo(ids.photos, 100);
  photo(ids.photos, 200, "pending");
  photo(ids.voice, 50);
  insertMessage({ id: crypto.randomUUID(), eventId: ids.voice, guestId: "g", guestName: null, text: "", audioExt: "webm", audioBytes: 700, audioSeconds: 3, status: "visible" });
  insertMessage({ id: crypto.randomUUID(), eventId: ids.voice, guestId: "g", guestName: null, text: "written", audioExt: null, audioBytes: null, audioSeconds: null, status: "visible" });
  return { events, ids };
}

describe("storage use in the admin", () => {
  it("shows the same figure as the limit, voice notes included", async () => {
    const { events, ids } = await setup();
    const { eventUsedBytes, usedBytesByEvent } = await import("@/lib/eventStorage");
    const { getStats } = await import("@/lib/stats");
    const expected = { [ids.photos]: 300, [ids.voice]: 750, [ids.empty]: 0 };

    expect(Object.fromEntries(events.listEvents({ all: true }).map((e) => [e.id, e.bytes]))).toEqual(expected);
    for (const [id, bytes] of Object.entries(expected)) {
      expect(eventUsedBytes(id)).toBe(bytes);
      expect(getStats(id).totals.bytes).toBe(bytes);
    }
    expect(getStats({ all: true }).totals.bytes).toBe(1050);
    expect(getStats({ all: false, eventIds: [ids.voice] }).totals.bytes).toBe(750);
    expect(getStats({ all: false, eventIds: [] }).totals.bytes).toBe(0);
    expect(usedBytesByEvent([ids.photos])).toEqual(new Map([[ids.photos, 300]]));
  });

  it("sorts the event list by storage, across pages", async () => {
    const { events, ids } = await setup();
    const page = (n: number, sort?: "storage") => events.pageEvents({ all: true }, { page: n, perPage: 2, sort }).events.map((e) => e.id);
    expect([...page(1), ...page(2)]).toEqual([ids.empty, ids.voice, ids.photos]);
    expect([...page(1, "storage"), ...page(2, "storage")]).toEqual([ids.voice, ids.photos, ids.empty]);
  });
});
