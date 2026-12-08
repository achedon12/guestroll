import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => (env = await freshEnv()));
afterEach(() => env.cleanup());

const KEY = "0b9e4c1a-2f43-4d7e-9a51-6c8d2e7f1b30";

async function setup() {
  const events = await import("@/lib/events");
  const photos = await import("@/lib/photos");
  const { getDb } = await import("@/lib/db/client");
  const schema = await import("@/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  const event = events.createEvent({ name: "Resends" });
  const other = events.createEvent({ name: "Another party" });
  const row = (eventId: string, guestId: string, uploadKey?: string | null) => ({
    id: crypto.randomUUID(),
    eventId,
    guestId,
    guestName: null,
    width: 1,
    height: 1,
    bytes: 1,
    status: "visible" as const,
    uploadKey,
  });
  const rowsOf = (eventId: string) => getDb().select().from(schema.photos).where(eq(schema.photos.eventId, eventId)).all();
  return { event, other, photos, row, rowsOf };
}

describe("uploads sent again with the same key", () => {
  it("are stored once: the second insert gets the first photo back", async () => {
    const { event, photos, row, rowsOf } = await setup();
    const first = photos.insertPhotoOnce(row(event.id, "alice", KEY));
    const again = photos.insertPhotoOnce(row(event.id, "alice", KEY));
    expect(first.created).toBe(true);
    expect(again).toEqual({ photo: first.photo, created: false });
    expect(rowsOf(event.id)).toHaveLength(1);
    expect(photos.countGuestPhotos(event.id, "alice")).toBe(1);
    expect(photos.findPhotoByUploadKey(event.id, "alice", KEY)?.id).toBe(first.photo.id);
  });

  it("racing each other leave one row, and every one of them gets its id", async () => {
    const { event, photos, row, rowsOf } = await setup();
    // As if each had looked the key up before any of them was written.
    const results = await Promise.all(Array.from({ length: 5 }, async () => photos.insertPhotoOnce(row(event.id, "alice", KEY))));
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.photo.id)).size).toBe(1);
    expect(rowsOf(event.id)).toHaveLength(1);
  });

  it("different keys are different photos", async () => {
    const { event, photos, row, rowsOf } = await setup();
    const a = photos.insertPhotoOnce(row(event.id, "alice", KEY));
    const b = photos.insertPhotoOnce(row(event.id, "alice", "f3c2a1b0-9e8d-4c7b-a6f5-e4d3c2b1a090"));
    expect(a.created && b.created).toBe(true);
    expect(rowsOf(event.id)).toHaveLength(2);
  });

  it("without a key, nothing changes: every upload is a photo", async () => {
    const { event, photos, row, rowsOf } = await setup();
    photos.insertPhoto(row(event.id, "alice"));
    photos.insertPhoto(row(event.id, "alice", null));
    expect(photos.insertPhotoOnce(row(event.id, "alice", null)).created).toBe(true);
    expect(rowsOf(event.id)).toHaveLength(3);
    expect(rowsOf(event.id).every((p) => p.uploadKey === null)).toBe(true);
  });

  it("another guest's key, or the same key at another event, neither finds nor blocks the photo", async () => {
    const { event, other, photos, row, rowsOf } = await setup();
    const alice = photos.insertPhotoOnce(row(event.id, "alice", KEY));
    expect(photos.findPhotoByUploadKey(event.id, "bob", KEY)).toBeUndefined();
    expect(photos.findPhotoByUploadKey(other.id, "alice", KEY)).toBeUndefined();

    const bob = photos.insertPhotoOnce(row(event.id, "bob", KEY));
    const elsewhere = photos.insertPhotoOnce(row(other.id, "alice", KEY));
    expect(bob.created).toBe(true);
    expect(elsewhere.created).toBe(true);
    expect(bob.photo.id).not.toBe(alice.photo.id);
    expect(bob.photo.guestId).toBe("bob");
    expect(rowsOf(event.id)).toHaveLength(2);
    expect(rowsOf(other.id)).toHaveLength(1);
  });

  it("other failures still throw: an event deleted meanwhile is not a resend", async () => {
    const { photos, row } = await setup();
    expect(() => photos.insertPhotoOnce(row("no-such-event", "alice", KEY))).toThrow();
  });

  it("a key freed by deleting the photo can be used again", async () => {
    const { event, photos, row, rowsOf } = await setup();
    const first = photos.insertPhotoOnce(row(event.id, "alice", KEY));
    expect(await photos.deleteGuestPhoto(first.photo.id, event.id, "alice")).toBe(true);
    expect(photos.insertPhotoOnce(row(event.id, "alice", KEY)).created).toBe(true);
    expect(rowsOf(event.id)).toHaveLength(1);
  });
});
