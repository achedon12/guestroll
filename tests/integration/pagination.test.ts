import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => (env = await freshEnv()));
afterEach(() => env.cleanup());

// Parallel uploads and the photographer import give many photos the same millisecond.
const T0 = 1_760_000_000_000;
const timeOf = (i: number) => T0 + Math.floor(i / 7) * 1000;

async function setup(total: number) {
  const events = await import("@/lib/events");
  const photos = await import("@/lib/photos");
  const { getDb } = await import("@/lib/db/client");
  const schema = await import("@/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  const event = events.createEvent({ name: "Same millisecond" });
  for (let i = 0; i < total; i++) {
    const row = photos.insertPhoto({ id: crypto.randomUUID(), eventId: event.id, guestId: `g${i % 5}`, guestName: null, width: 1, height: 1, bytes: 1, status: i % 3 ? "visible" : "pending" });
    getDb().update(schema.photos).set({ createdAt: timeOf(i) }).where(eq(schema.photos.id, row.id)).run();
  }
  return { event: events.getEventById(event.id)!, photos };
}

describe("admin photo pagination", () => {
  it("reaches every photo exactly once with the (createdAt, id) cursor", async () => {
    const { event, photos } = await setup(250);
    const seen: string[] = [];
    let cursor: { before: number; beforeId: string } | undefined;
    for (let page = 0; page < 20; page++) {
      const rows = photos.listPhotos(event, "album", { limit: 20, before: cursor?.before, beforeId: cursor?.beforeId });
      seen.push(...rows.map((r) => r.id));
      if (rows.length < 20) break;
      const last = rows[rows.length - 1];
      cursor = { before: last.createdAt, beforeId: last.id };
    }
    expect(seen).toHaveLength(250);
    expect(new Set(seen).size).toBe(250);
  });

  it("keeps the time-only cursor unchanged when no id is given (the guest routes)", async () => {
    const { event, photos } = await setup(30);
    const first = photos.listPhotos(event, "album", { limit: 10 });
    const last = first[first.length - 1];
    const next = photos.listPhotos(event, "album", { limit: 100, before: last.createdAt });
    // Exactly the old rule: strictly older than the last photo's millisecond.
    expect(next.every((p) => p.createdAt < last.createdAt)).toBe(true);
    const all = photos.listPhotos(event, "album", { limit: 100 });
    expect(next.map((p) => p.id)).toEqual(all.filter((p) => p.createdAt < last.createdAt).map((p) => p.id));
    // A guest's view is unaffected by `beforeId` being absent.
    const guest = photos.listPhotos(event, { guestId: "g1" }, { limit: 100, before: last.createdAt });
    expect(guest.every((p) => p.guestId === "g1" && p.createdAt < last.createdAt)).toBe(true);
  });

  it("pages guestbook messages sharing a millisecond without skipping any", async () => {
    const events = await import("@/lib/events");
    const m = await import("@/lib/messages");
    const { getDb } = await import("@/lib/db/client");
    const { messages } = await import("@/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    const created = events.createEvent({ name: "Book", guestbookEnabled: true });
    for (let i = 0; i < 60; i++) {
      const row = m.insertMessage({ id: crypto.randomUUID(), eventId: created.id, guestId: "g", guestName: null, text: `hi ${i}`, audioExt: null, audioBytes: null, audioSeconds: null, status: "visible" });
      getDb().update(messages).set({ createdAt: timeOf(i) }).where(eq(messages.id, row.id)).run();
    }
    const event = events.getEventById(created.id)!;
    const seen = new Set<string>();
    let cursor: { before: number; beforeId: string } | undefined;
    for (let page = 0; page < 20; page++) {
      const rows = m.listMessages(event, "book", { limit: 8, before: cursor?.before, beforeId: cursor?.beforeId });
      rows.forEach((r) => seen.add(r.id));
      if (rows.length < 8) break;
      cursor = { before: rows[rows.length - 1].createdAt, beforeId: rows[rows.length - 1].id };
    }
    expect(seen.size).toBe(60);
  });
});
