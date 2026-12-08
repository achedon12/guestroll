import Database from "better-sqlite3";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => (env = await freshEnv()));
afterEach(() => env.cleanup());

type Status = "visible" | "pending" | "hidden";

async function setup() {
  const events = await import("@/lib/events");
  const photos = await import("@/lib/photos");
  const reactions = await import("@/lib/reactions");
  const policy = await import("@/lib/policy");
  const { getDb } = await import("@/lib/db/client");
  const schema = await import("@/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  let clock = 1_760_000_000_000;
  const add = (eventId: string, guestId: string, status: Status = "visible") => {
    const row = photos.insertPhoto({ id: crypto.randomUUID(), eventId, guestId, guestName: guestId, width: 1, height: 1, bytes: 1, status });
    // One second apart: "newest first" is then the insertion order reversed.
    getDb().update(schema.photos).set({ createdAt: (clock += 1000) }).where(eq(schema.photos.id, row.id)).run();
    return { ...row, createdAt: clock };
  };
  const shared = () => events.getEventById(events.createEvent({ name: "Party", sharedAlbum: "during" }).id)!;
  const guest = (id: string, eventId: string) => ({ guestId: id, unlocked: [eventId] });
  return { events, photos, reactions, policy, getDb, schema, add, shared, guest };
}

describe("guest reactions", () => {
  it("toggles one heart per guest and photo, and a double tap keeps one", async () => {
    const { reactions, add, shared } = await setup();
    const event = shared();
    const photo = add(event.id, "alice");
    expect(reactions.setReaction(photo, "bob", true)).toBe(1);
    expect(reactions.setReaction(photo, "bob", true)).toBe(1);
    expect(reactions.setReaction(photo, "carol", true)).toBe(2);
    expect(reactions.setReaction(photo, "bob", false)).toBe(1);
    // Taking back a heart that isn't there changes nothing.
    expect(reactions.setReaction(photo, "bob", false)).toBe(1);
    expect(reactions.countReactions(photo.id)).toBe(1);
  });

  it("survives the same heart written at the same moment by another connection (the unique index)", async () => {
    const { reactions, add, shared, getDb } = await setup();
    const event = shared();
    const photo = add(event.id, "alice");
    getDb();
    // A second writer on the same file, as a second request would be on another thread.
    const other = new Database(path.join(env.dir, "guestroll.db"));
    try {
      other.prepare("insert into photo_reactions (photo_id, event_id, guest_id) values (?, ?, ?)").run(photo.id, event.id, "bob");
      expect(() => other.prepare("insert into photo_reactions (photo_id, event_id, guest_id) values (?, ?, ?)").run(photo.id, event.id, "bob")).toThrow(/UNIQUE/);
    } finally {
      other.close();
    }
    expect(reactions.setReaction(photo, "bob", true)).toBe(1);
    await Promise.all(Array.from({ length: 20 }, async () => reactions.setReaction(photo, "bob", true)));
    expect(reactions.countReactions(photo.id)).toBe(1);
  });

  it("gives each guest the counts and their own state, never who", async () => {
    const { reactions, photos, add, shared } = await setup();
    const event = shared();
    const a = add(event.id, "alice");
    const b = add(event.id, "bob");
    const pending = add(event.id, "bob", "pending");
    reactions.setReaction(a, "bob", true);
    reactions.setReaction(a, "carol", true);
    reactions.setReaction(b, "alice", true);
    const page = (guestId?: string) =>
      reactions.withReactions(
        [a, b, pending].map((p) => photos.toPhotoDto(p, { guestId })),
        guestId,
      );
    const forBob = page("bob");
    expect(forBob.map((p) => [p.reactions, p.reacted])).toEqual([
      [2, true],
      [1, false],
      [undefined, undefined],
    ]);
    expect(page("alice").map((p) => p.reacted)).toEqual([false, true, undefined]);
    // The admins' page: counts, no `reacted`.
    expect(reactions.withReactions([photos.toPhotoDto(a, { admin: { all: true } })])[0]).toMatchObject({ reactions: 2 });
    expect("reacted" in reactions.withReactions([photos.toPhotoDto(a, { admin: { all: true } })])[0]).toBe(false);
    expect(JSON.stringify(forBob)).not.toContain("carol");
  });

  it("is refused on pending, hidden and other events' photos, through gallery links, to admins and with hearts off", async () => {
    const { policy, events, add, shared, guest } = await setup();
    const event = shared();
    const other = shared();
    const visible = add(event.id, "alice");
    const bob = guest("bob", event.id);
    expect(policy.canReact(event, visible, bob)).toBe(true);
    // Their own photo too.
    expect(policy.canReact(event, visible, guest("alice", event.id))).toBe(true);
    expect(policy.canReact(event, add(event.id, "alice", "pending"), bob)).toBe(false);
    expect(policy.canReact(event, add(event.id, "alice", "hidden"), bob)).toBe(false);
    expect(policy.canReact(other, visible, guest("bob", other.id))).toBe(false);
    expect(policy.canReact(event, add(other.id, "alice"), bob)).toBe(false);
    // Not joined, a gallery link, an admin: none of them is a guest of the event.
    expect(policy.canReact(event, visible, { guestId: "bob", unlocked: [] })).toBe(false);
    expect(policy.canReact(event, visible, { unlocked: [], shares: [{ shareId: "s", eventId: event.id, allowDownload: true, favoritesOnly: false }] })).toBe(false);
    expect(policy.canReact(event, visible, { admin: { all: true }, unlocked: [] })).toBe(false);

    const off = events.updateEvent(event.id, { guestReactions: false })!;
    expect(policy.reactionsOpen(off)).toBe(false);
    expect(policy.canReact(off, visible, bob)).toBe(false);
    const privateAlbum = events.updateEvent(event.id, { guestReactions: true, sharedAlbum: "off" })!;
    expect(policy.canReact(privateAlbum, visible, bob)).toBe(false);
  });

  it("stays open once uploads close, and with `after`, opens when the event ends", async () => {
    const { policy, events, add, guest } = await setup();
    const event = events.createEvent({ name: "Later", sharedAlbum: "after", uploadsOpen: false });
    const photo = add(event.id, "alice");
    const bob = guest("bob", event.id);
    expect(policy.canReact(events.getEventById(event.id)!, photo, bob)).toBe(false);
    const ended = events.getEventById(event.id)!;
    expect(policy.canReact({ ...ended, endedAt: Date.now() - 1 }, photo, bob)).toBe(true);
    const closed = events.updateEvent(event.id, { sharedAlbum: "during", uploadsCloseAt: Date.now() - 1000 })!;
    expect(policy.canReact(closed, photo, bob)).toBe(true);
  });

  it("stops counting a hidden photo's hearts, and counts them again once approved", async () => {
    const { reactions, photos, add, shared } = await setup();
    const event = shared();
    const a = add(event.id, "alice");
    reactions.setReaction(a, "bob", true);
    expect(reactions.reactionStats(event.id).total).toBe(1);
    photos.setPhotoStatus([a.id], event.id, "hidden");
    expect(reactions.reactionStats(event.id)).toEqual({ total: 0, top: [] });
    expect(photos.countPhotosByFilter(event.id, 0).loved).toBe(0);
    expect(photos.listPhotos(event, "album", { loved: true })).toEqual([]);
    photos.setPhotoStatus([a.id], event.id, "visible");
    expect(reactions.reactionStats(event.id).total).toBe(1);
  });

  it("goes with a deleted photo, leaves the guest's hearts on other photos, and goes with the event", async () => {
    const { reactions, photos, events, add, shared, getDb, schema } = await setup();
    const event = shared();
    const bobs = add(event.id, "bob");
    const alices = add(event.id, "alice");
    reactions.setReaction(bobs, "alice", true);
    reactions.setReaction(alices, "bob", true);
    // Bob takes his photo back: Alice's heart on it goes, Bob's heart on Alice's photo stays.
    expect(await photos.deleteGuestPhoto(bobs.id, event.id, "bob")).toBe(true);
    expect(reactions.countReactions(bobs.id)).toBe(0);
    expect(reactions.countReactions(alices.id)).toBe(1);
    // The hosts delete: same.
    await photos.deletePhotos([alices.id], event.id);
    expect(getDb().select().from(schema.photoReactions).all()).toEqual([]);

    const again = add(event.id, "carol");
    reactions.setReaction(again, "dan", true);
    await events.deleteEvent(event.id);
    expect(getDb().select().from(schema.photoReactions).all()).toEqual([]);
  });

  it("keeps every event's counts to itself", async () => {
    const { reactions, photos, add, shared } = await setup();
    const one = shared();
    const two = shared();
    const p1 = add(one.id, "alice");
    const p2 = add(two.id, "alice");
    reactions.setReaction(p1, "bob", true);
    reactions.setReaction(p1, "carol", true);
    reactions.setReaction(p2, "bob", true);
    expect(reactions.reactionStats(one.id)).toMatchObject({ total: 2, top: [{ id: p1.id, reactions: 2 }] });
    expect(reactions.reactionStats(two.id)).toMatchObject({ total: 1, top: [{ id: p2.id, reactions: 1 }] });
    expect(photos.countPhotosByFilter(one.id, 0).loved).toBe(1);
    expect(photos.listPhotos(two, "album", { loved: true }).map((p) => p.id)).toEqual([p2.id]);
  });

  it("lists the most loved first, and pages through them without a repeat", async () => {
    const { reactions, photos, add, shared } = await setup();
    const event = shared();
    const list = Array.from({ length: 12 }, (_, i) => add(event.id, `g${i}`));
    add(event.id, "nobody-loves-me");
    // Photo i gets i % 4 hearts: three of each count, newest first among equals.
    list.forEach((p, i) => {
      for (let n = 0; n < i % 4; n++) reactions.setReaction(p, `fan${n}`, true);
    });
    const loved = list.filter((_, i) => i % 4 > 0);
    const expected = [...loved].sort((a, b) => reactions.countReactions(b.id) - reactions.countReactions(a.id) || b.createdAt - a.createdAt).map((p) => p.id);
    expect(photos.listPhotos(event, "album", { loved: true, limit: 100 }).map((p) => p.id)).toEqual(expected);
    expect(photos.listPhotoIds(event, { loved: true }, 100).map((p) => p.id)).toEqual(expected);

    const seen: string[] = [];
    let cursor: { before: number; beforeId: string; beforeLoves: number } | undefined;
    for (let page = 0; page < 10; page++) {
      const rows = photos.listPhotos(event, "album", { loved: true, limit: 4, ...cursor });
      seen.push(...rows.map((r) => r.id));
      if (rows.length < 4) break;
      const last = rows[rows.length - 1];
      cursor = { before: last.createdAt, beforeId: last.id, beforeLoves: reactions.countReactions(last.id) };
    }
    expect(seen).toEqual(expected);
  });
});
