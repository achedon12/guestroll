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

  it("remembers the last place per event, switches on a new code, forgets a deleted one", async () => {
    const { spots, event } = await setup();
    const e = event();
    const [one, two] = spots.createSpots(e.id, ["Table 1", "Table 2"]);
    const session: { spots?: Record<string, string> } = {};
    spots.rememberSpot(session, e.id, one.id);
    // Reopened without the code's parameter: still table 1.
    expect(spots.currentSpot(e.id, null, session)?.id).toBe(one.id);
    // The main code or an unknown one keeps it; another table's code wins.
    expect(spots.currentSpot(e.id, "unknown123", session)?.id).toBe(one.id);
    expect(spots.currentSpot(e.id, two.id, session)?.id).toBe(two.id);
    spots.rememberSpot(session, e.id, two.id);
    expect(spots.currentSpot(e.id, null, session)?.id).toBe(two.id);
    spots.deleteSpot(e.id, two.id);
    expect(spots.currentSpot(e.id, null, session)).toBeUndefined();
  });

  it("keeps a small cookie: the places of the 20 most recent events", async () => {
    const { spots } = await setup();
    const session: { spots?: Record<string, string> } = {};
    for (let i = 0; i < 30; i++) spots.rememberSpot(session, `event-${i}`, "abcdefghjk");
    expect(Object.keys(session.spots!)).toHaveLength(20);
    expect(session.spots!["event-29"]).toBe("abcdefghjk");
    expect(session.spots!["event-0"]).toBeUndefined();
    // The same event again moves to the end, not twice.
    spots.rememberSpot(session, "event-15", "mnpqrstuvw");
    expect(Object.keys(session.spots!)).toHaveLength(20);
    expect(Object.keys(session.spots!).at(-1)).toBe("event-15");
  });

  it("tags no photo of the booth, whatever its tablet scanned", async () => {
    const { spots, event, getDb, schema, eq } = await setup();
    const e = event();
    const [table] = spots.createSpots(e.id, ["Table 1"]);
    getDb().update(schema.events).set({ boothKey: "booth-key-0123456789abcd" }).where(eq(schema.events.id, e.id)).run();
    const booth = { ...e, boothKey: "booth-key-0123456789abcd" };
    const session = { booths: { [e.id]: "booth-key-0123456789abcd" }, spots: { [e.id]: table.id } };
    expect(spots.uploadSpotId(booth, table.id, session)).toBeNull();
    expect(spots.uploadSpotId(booth, table.id, { spots: { [e.id]: table.id } })).toBe(table.id);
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
    // The admin's view of a photo names its place; a guest's doesn't.
    const [row] = photos.listPhotos(event2, "album", { spotId: two.id });
    expect(photos.toPhotoDto(row, { admin: { all: true } }).spotId).toBe(two.id);
    expect(photos.toPhotoDto(row, { guestId: "g" })).not.toHaveProperty("spotId");
  });

  it("keeps the places and their codes when the event link changes", async () => {
    const { spots, events, event } = await setup();
    const e = event();
    const [table] = spots.createSpots(e.id, ["Table 1"]);
    const session = { spots: { [e.id]: table.id } };
    const rotated = events.rotateSlug(e.id)!;
    expect(rotated.slug).not.toBe(e.slug);
    expect(events.getEventBySlug(rotated.slug)?.id).toBe(e.id);
    expect(spots.getSpot(rotated.id, table.id)?.label).toBe("Table 1");
    // The guest's cookie is keyed by event, not by link.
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
