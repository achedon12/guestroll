import { afterEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
afterEach(() => env?.cleanup());

describe("dashboard card prints", () => {
  it("shows approved photos only: an event with only photos waiting or hidden has none", async () => {
    env = await freshEnv();
    const events = await import("@/lib/events");
    const photos = await import("@/lib/photos");
    const { latestVisiblePhotos } = await import("@/lib/covers");
    const waiting = events.createEvent({ name: "Pre-moderated", moderation: "pre" });
    const shown = events.createEvent({ name: "Open album" });
    const add = (eventId: string, n: number, status: "visible" | "pending" | "hidden") => {
      const id = `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
      photos.insertPhoto({ id, eventId, guestId: "g", guestName: null, width: 1, height: 1, bytes: 1, status });
      return id;
    };
    add(waiting.id, 1, "pending");
    add(waiting.id, 2, "pending");
    add(waiting.id, 3, "hidden");
    const visible = [add(shown.id, 4, "visible"), add(shown.id, 5, "visible")];
    add(shown.id, 6, "pending");

    const covers = latestVisiblePhotos([waiting.id, shown.id]);
    expect(covers.get(waiting.id)).toEqual([]);
    expect(covers.get(shown.id)?.sort()).toEqual(visible.sort());
  });

  it("keeps the newest few per event", async () => {
    env = await freshEnv();
    const events = await import("@/lib/events");
    const photos = await import("@/lib/photos");
    const { latestVisiblePhotos } = await import("@/lib/covers");
    const { getDb } = await import("@/lib/db/client");
    const { photos: table } = await import("@/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    const event = events.createEvent({ name: "Busy" });
    // Sent out of order: the newest come first whatever order they were stored in.
    const byAge = new Map<number, string>();
    for (const minute of [3, 1, 5, 2, 4]) {
      const id = crypto.randomUUID();
      byAge.set(minute, id);
      photos.insertPhoto({ id, eventId: event.id, guestId: "g", guestName: null, width: 1, height: 1, bytes: 1, status: "visible" });
      getDb().update(table).set({ createdAt: minute * 60_000 }).where(eq(table.id, id)).run();
    }
    expect(latestVisiblePhotos([event.id]).get(event.id)).toEqual([byAge.get(5), byAge.get(4), byAge.get(3)]);
    expect(latestVisiblePhotos([event.id], 2).get(event.id)).toEqual([byAge.get(5), byAge.get(4)]);
  });
});
