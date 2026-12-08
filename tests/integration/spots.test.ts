import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NO_SPOT } from "@/lib/constants";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => (env = await freshEnv()));
afterEach(() => env.cleanup());

type Status = "visible" | "pending" | "hidden";

async function setup() {
  const events = await import("@/lib/events");
  const photos = await import("@/lib/photos");
  const messages = await import("@/lib/messages");
  const spots = await import("@/lib/spots");
  const { getDb } = await import("@/lib/db/client");
  const schema = await import("@/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  const event = () => events.getEventById(events.createEvent({ name: "Wedding" }).id)!;
  const photo = (eventId: string, spotId: string | null, status: Status = "visible") =>
    photos.insertPhoto({ id: crypto.randomUUID(), eventId, guestId: "g", guestName: null, width: 1, height: 1, bytes: 1, status, spotId });
  const message = (eventId: string, spotId: string | null) =>
    messages.insertMessage({ id: crypto.randomUUID(), eventId, guestId: "g", guestName: null, text: "hi", audioExt: null, audioBytes: null, audioSeconds: null, status: "visible", spotId });
  return { events, photos, messages, spots, getDb, schema, eq, event, photo, message };
}

describe("places of an event", () => {
  it("creates, renames, reorders and deletes places, in the hosts' order", async () => {
    const { spots, event } = await setup();
    const e = event();
    const [a] = spots.createSpots(e.id, ["Terrace"]);
    const tables = spots.createSpots(e.id, ["Table 1", "Table 2", "Table 3"]);
    expect(spots.listSpots(e.id).map((s) => s.label)).toEqual(["Terrace", "Table 1", "Table 2", "Table 3"]);

    expect(spots.renameSpot(e.id, a.id, "Garden")?.label).toBe("Garden");
    // The code stays: a printed card keeps working after a rename.
    expect(spots.getSpot(e.id, a.id)?.label).toBe("Garden");

    spots.reorderSpots(e.id, [tables[2].id, tables[0].id]);
    // Listed first in that order, the others after in their order.
    expect(spots.listSpots(e.id).map((s) => s.label)).toEqual(["Table 3", "Table 1", "Garden", "Table 2"]);
    // Ids of another event or made up change nothing for them.
    const other = event();
    const [foreign] = spots.createSpots(other.id, ["Elsewhere"]);
    spots.reorderSpots(e.id, [foreign.id, "zzzzzzzzzz", tables[1].id, tables[1].id]);
    expect(spots.listSpots(e.id).map((s) => s.label)).toEqual(["Table 2", "Table 3", "Table 1", "Garden"]);
    expect(spots.listSpots(other.id).map((s) => s.label)).toEqual(["Elsewhere"]);

    expect(spots.renameSpot(other.id, a.id, "Hijack")).toBeUndefined();
    expect(spots.deleteSpot(other.id, a.id)).toBe(false);
    expect(spots.deleteSpot(e.id, a.id)).toBe(true);
    // A place added after a deletion goes at the end.
    spots.createSpot(e.id, "Bar");
    expect(spots.listSpots(e.id).map((s) => s.label)).toEqual(["Table 2", "Table 3", "Table 1", "Bar"]);
  });

  it("gives every place its own random code", async () => {
    const { spots, event } = await setup();
    const e = event();
    const created = spots.createSpots(e.id, Array.from({ length: spots.MAX_SPOTS }, (_, i) => `Table ${i + 1}`));
    const ids = new Set(created.map((s) => s.id));
    expect(ids.size).toBe(spots.MAX_SPOTS);
    for (const id of ids) expect(id).toMatch(spots.SPOT_ID);
  });

  it("ignores unknown codes and codes of other events: no place, never an error", async () => {
    const { spots, event } = await setup();
    const e = event();
    const other = event();
    const [here] = spots.createSpots(e.id, ["Table 1"]);
    const [there] = spots.createSpots(other.id, ["Table 1"]);
    expect(spots.currentSpot(e.id, here.id, {})?.id).toBe(here.id);
    for (const at of [there.id, "unknown123", "", null, undefined, 42, ["x"], "../../etc", "a".repeat(5000)]) expect(spots.currentSpot(e.id, at, {})).toBeUndefined();
  });

  it("stops at 100 places, checked with the insert", async () => {
    const { spots, event } = await setup();
    const e = event();
    expect(() => spots.createSpots(e.id, Array.from({ length: 101 }, (_, i) => `Table ${i + 1}`))).toThrow(spots.TooManySpots);
    expect(spots.countSpots(e.id)).toBe(0);
    spots.createSpots(e.id, Array.from({ length: 100 }, (_, i) => `Table ${i + 1}`));
    expect(() => spots.createSpot(e.id, "One more")).toThrow(spots.TooManySpots);
    expect(spots.countSpots(e.id)).toBe(100);
  });

  it("remembers the last place per event, switches on a new code, forgets a deleted one", async () => {
    const { spots, event } = await setup();
    const e = event();
    const other = event();
    const [one, two] = spots.createSpots(e.id, ["Table 1", "Table 2"]);
    const [elsewhere] = spots.createSpots(other.id, ["Bar"]);
    const session: { unlocked?: string[]; spots?: string[] } = { unlocked: [e.id, other.id] };
    spots.rememberSpot(session, e.id, one.id);
    spots.rememberSpot(session, other.id, elsewhere.id);
    // Reopened without the code's parameter: still table 1, and the other event keeps its own.
    expect(spots.currentSpot(e.id, null, session)?.id).toBe(one.id);
    expect(spots.currentSpot(other.id, null, session)?.id).toBe(elsewhere.id);
    // The main code or an unknown one keeps it; another table's code wins.
    expect(spots.currentSpot(e.id, "unknown123", session)?.id).toBe(one.id);
    expect(spots.currentSpot(e.id, two.id, session)?.id).toBe(two.id);
    spots.rememberSpot(session, e.id, two.id);
    expect(session.spots).toEqual([elsewhere.id, two.id]);
    expect(spots.currentSpot(e.id, null, session)?.id).toBe(two.id);
    spots.deleteSpot(e.id, two.id);
    expect(spots.currentSpot(e.id, null, session)).toBeUndefined();
    // An upload sent with a code no longer valid gets no place, not the remembered one.
    spots.rememberSpot(session, e.id, one.id);
    expect(spots.uploadSpotId(e, two.id, session)).toBeNull();
    expect(spots.uploadSpotId(e, null, session)).toBe(one.id);
    // A cookie from before (or tampered with) reads as no place.
    expect(spots.currentSpot(e.id, null, { spots: { [e.id]: one.id } as unknown as string[] })).toBeUndefined();
  });

  it("keeps a small cookie: one place for each of the 10 most recent events the guest still has access to", async () => {
    const { spots, event } = await setup();
    const events = Array.from({ length: 12 }, () => event());
    const places = events.map((e) => spots.createSpots(e.id, ["Table 1"])[0]);
    const session: { unlocked?: string[]; spots?: string[] } = { unlocked: events.map((e) => e.id) };
    events.forEach((e, i) => spots.rememberSpot(session, e.id, places[i].id));
    expect(session.spots).toEqual(places.slice(2).map((p) => p.id));
    expect(session.spots).toHaveLength(spots.REMEMBERED_EVENTS);
    // The same event again moves to the end, not twice.
    spots.rememberSpot(session, events[5].id, places[5].id);
    expect(session.spots).toHaveLength(10);
    expect(session.spots!.at(-1)).toBe(places[5].id);
    // Events whose access the cookie dropped, and deleted places, are left out at the next one remembered.
    session.unlocked = events.slice(8).map((e) => e.id);
    spots.deleteSpot(events[9].id, places[9].id);
    spots.rememberSpot(session, events[11].id, places[11].id);
    expect(session.spots).toEqual([places[8].id, places[10].id, places[11].id]);
  });

  it("keeps the fullest guest cookie under the 4 KB browsers accept", async () => {
    const { spots, event } = await setup();
    const { sealData } = await import("iron-session");
    const { randomToken } = await import("@/lib/security/ids");
    const booth = await import("@/lib/booth");
    const { parseGuestName } = await import("@/lib/validation");
    // The name that takes the most room in the cookie's JSON, among the longest of
    // each kind `parseGuestName` lets through: unpaired surrogates (6 bytes each
    // if they were kept), 3-byte characters, emoji, characters JSON escapes.
    const bytes = (s: string) => Buffer.byteLength(JSON.stringify(s));
    const longestName = ["\ud800".repeat(40), "\udc00".repeat(40), "€".repeat(40), "🎉".repeat(20), '"'.repeat(40), "\\".repeat(40)]
      .map((raw) => parseGuestName(raw)!)
      .reduce((a, b) => (bytes(b) > bytes(a) ? b : a));
    expect(bytes(longestName)).toBe(2 + 40 * 3);
    // The most a guest cookie holds: 50 events' access (join, unlock, booth), a
    // place and a booth for as many as are remembered, the longest name.
    const events = Array.from({ length: 50 }, () => event());
    const unlocked = events.map((e) => e.id);
    const session: { guestId: string; name: string; unlocked: string[]; booths: Record<string, string>; spots?: string[] } = {
      guestId: crypto.randomUUID(),
      name: longestName,
      unlocked,
      booths: {},
    };
    for (const e of events) spots.rememberSpot(session, e.id, spots.createSpots(e.id, ["Table 1"])[0].id);
    for (const e of events) booth.rememberBooth(session, e.id, randomToken(24));
    expect(session.spots).toHaveLength(spots.REMEMBERED_EVENTS);
    expect(Object.keys(session.booths)).toHaveLength(booth.REMEMBERED_BOOTHS);
    const seal = await sealData(session, { password: "x".repeat(48), ttl: 30 * 24 * 60 * 60 });
    // As the browser gets it: name, value and attributes.
    const cookie = `gr_guest=${seal}; Max-Age=2592000; Path=/; Expires=Thu, 01 Jan 2099 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`;
    // Under the 4096 bytes browsers accept, with room to spare (a longer domain or path attribute).
    expect(Buffer.byteLength(cookie)).toBeLessThan(4096 - 150);
  });

  it("keeps the booths of the 5 most recent events the device still has access to", async () => {
    const booth = await import("@/lib/booth");
    const ids = Array.from({ length: 8 }, (_, i) => `event-${i}`);
    const session: { unlocked?: string[]; booths?: Record<string, string> } = { unlocked: ids };
    for (const id of ids) booth.rememberBooth(session, id, `key-${id}`);
    expect(Object.keys(session.booths!)).toEqual(ids.slice(3));
    // Set up again: moves to the end, with its new key.
    booth.rememberBooth(session, "event-4", "new-key");
    expect(Object.entries(session.booths!).at(-1)).toEqual(["event-4", "new-key"]);
    expect(Object.keys(session.booths!)).toHaveLength(5);
    // Events whose access the cookie dropped lose their booth.
    session.unlocked = ["event-6", "event-7"];
    booth.rememberBooth(session, "event-7", "key-event-7");
    expect(Object.keys(session.booths!)).toEqual(["event-6", "event-7"]);
  });

  it("tags no photo of the booth, whatever its tablet scanned", async () => {
    const { spots, event, getDb, schema, eq } = await setup();
    const e = event();
    const [table] = spots.createSpots(e.id, ["Table 1"]);
    getDb().update(schema.events).set({ boothKey: "booth-key-0123456789abcd" }).where(eq(schema.events.id, e.id)).run();
    const booth = { ...e, boothKey: "booth-key-0123456789abcd" };
    const session = { booths: { [e.id]: "booth-key-0123456789abcd" }, spots: [table.id] };
    expect(spots.uploadSpotId(booth, table.id, session)).toBeNull();
    expect(spots.uploadSpotId(booth, table.id, { spots: [table.id] })).toBe(table.id);
  });

  it("keeps the photos and messages of a deleted place, with no place", async () => {
    const { spots, photos, messages, event, photo, message } = await setup();
    const e = event();
    const [table] = spots.createSpots(e.id, ["Table 4"]);
    const p = photo(e.id, table.id);
    const m = message(e.id, table.id);
    expect(spots.deleteSpot(e.id, table.id)).toBe(true);
    expect(photos.getPhoto(p.id)?.spotId).toBeNull();
    expect(messages.getMessage(m.id)?.spotId).toBeNull();
    expect(spots.countUnplaced(e.id)).toBe(1);
  });

  it("filters and counts photos per place, hidden ones left out like the rest of the stats", async () => {
    const { spots, photos, event, photo } = await setup();
    const e = event();
    const [one, two] = spots.createSpots(e.id, ["Table 1", "Table 2"]);
    photo(e.id, one.id);
    photo(e.id, one.id, "pending");
    photo(e.id, one.id, "hidden");
    photo(e.id, two.id);
    photo(e.id, null);
    photo(e.id, null, "hidden");
    expect(spots.listSpots(e.id).map((s) => [s.label, s.photos])).toEqual([
      ["Table 1", 2],
      ["Table 2", 1],
    ]);
    expect(spots.countUnplaced(e.id)).toBe(1);

    const event2 = (await import("@/lib/events")).getEventById(e.id)!;
    expect(photos.listPhotos(event2, "album", { spotId: one.id })).toHaveLength(3);
    expect(photos.listPhotos(event2, "album", { spotId: NO_SPOT })).toHaveLength(2);
    const counts = photos.countPhotosByFilter(e.id, 0, { spotId: one.id });
    expect([counts.all, counts.visible, counts.pending, counts.hidden]).toEqual([3, 1, 1, 1]);
    expect(photos.countPhotosByFilter(e.id, 0, { spotId: NO_SPOT }).all).toBe(2);
    expect(photos.listPhotoIds(event2, { spotId: NO_SPOT }, 100)).toHaveLength(2);
    // The place filter's counts follow the status tab, as the list does, whatever place is selected.
    expect(photos.countPhotosBySpot(e.id, {})).toEqual({ [one.id]: 3, [two.id]: 1, [NO_SPOT]: 2 });
    expect(photos.countPhotosBySpot(e.id, { status: "visible", spotId: one.id })).toEqual({ [one.id]: 1, [two.id]: 1, [NO_SPOT]: 1 });
    expect(photos.countPhotosBySpot(e.id, { status: "pending" })).toEqual({ [one.id]: 1 });
    // The admin's view of a photo names its place; a guest's doesn't.
    const [row] = photos.listPhotos(event2, "album", { spotId: two.id });
    expect(photos.toPhotoDto(row, { admin: { all: true } }).spotId).toBe(two.id);
    expect(photos.toPhotoDto(row, { guestId: "g" })).not.toHaveProperty("spotId");
  });

  it("keeps the places and their codes when the event link changes", async () => {
    const { spots, events, event } = await setup();
    const e = event();
    const [table] = spots.createSpots(e.id, ["Table 1"]);
    const session = { spots: [table.id] };
    const rotated = events.rotateSlug(e.id)!;
    expect(rotated.slug).not.toBe(e.slug);
    expect(events.getEventBySlug(rotated.slug)?.id).toBe(e.id);
    expect(spots.getSpot(rotated.id, table.id)?.label).toBe("Table 1");
    // The guest's cookie holds place ids, not links.
    expect(spots.currentSpot(rotated.id, null, session)?.id).toBe(table.id);
  });

  it("copies the places of a duplicated event in order, with new codes", async () => {
    const { spots, events, event } = await setup();
    const e = event();
    const made = spots.createSpots(e.id, ["Terrace", "Table 1", "Table 2"]);
    spots.reorderSpots(e.id, [made[2].id]);
    const copy = await events.duplicateEvent(e, "Next year");
    const copied = spots.listSpots(copy.id);
    expect(copied.map((s) => s.label)).toEqual(["Table 2", "Terrace", "Table 1"]);
    expect(copied.some((s) => made.some((m) => m.id === s.id))).toBe(false);
    // The old codes still point at the old event only.
    expect(spots.getSpot(copy.id, made[0].id)).toBeUndefined();
  });
});

describe("the places migration", () => {
  it("numbers the places an instance already had in the order it showed them", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { default: Database } = await import("better-sqlite3");
    const { drizzle } = await import("drizzle-orm/better-sqlite3");
    const { migrate } = await import("drizzle-orm/better-sqlite3/migrator");
    const root = path.resolve(__dirname, "../..");
    // The database as it was just before this migration.
    const folder = path.join(env.dir, "migrations");
    fs.mkdirSync(path.join(folder, "meta"), { recursive: true });
    const journal = JSON.parse(fs.readFileSync(path.join(root, "drizzle/meta/_journal.json"), "utf8"));
    journal.entries = journal.entries.slice(0, journal.entries.findIndex((e: { tag: string }) => e.tag.endsWith("_places")));
    fs.writeFileSync(path.join(folder, "meta/_journal.json"), JSON.stringify(journal));
    for (const entry of journal.entries) fs.copyFileSync(path.join(root, "drizzle", `${entry.tag}.sql`), path.join(folder, `${entry.tag}.sql`));
    const sqlite = new Database(path.join(env.dir, "guestroll.db"));
    migrate(drizzle(sqlite), { migrationsFolder: folder });
    sqlite.prepare("insert into events (id, slug, name) values ('e1', 'party-ab12cd34', 'Party'), ('e2', 'other-ab12cd34', 'Other')").run();
    const spot = sqlite.prepare("insert into spots (id, event_id, label, created_at) values (?, ?, ?, ?)");
    spot.run("bbbbbbbbbb", "e1", "Bar", 2000);
    spot.run("aaaaaaaaaa", "e1", "Terrace", 1000);
    spot.run("cccccccccc", "e1", "Dance floor", 2000);
    spot.run("dddddddddd", "e2", "Hall", 5000);
    sqlite.prepare("insert into messages (id, event_id, guest_id, text, status) values ('m1', 'e1', 'g', 'hi', 'visible')").run();
    sqlite.close();

    const { spots, messages, getDb } = await setup();
    // As the list read before: oldest first, then by name.
    expect(spots.listSpots("e1").map((s) => s.label)).toEqual(["Terrace", "Bar", "Dance floor"]);
    expect(spots.listSpots("e2").map((s) => s.label)).toEqual(["Hall"]);
    const positions = getDb().$client.prepare("select id, position from spots order by id").all();
    expect(positions).toEqual([
      { id: "aaaaaaaaaa", position: 0 },
      { id: "bbbbbbbbbb", position: 1 },
      { id: "cccccccccc", position: 2 },
      { id: "dddddddddd", position: 0 },
    ]);
    expect(messages.getMessage("m1")?.spotId).toBeNull();
    // A new place goes after them.
    expect(spots.createSpot("e1", "Garden").position).toBe(3);
  });
});
