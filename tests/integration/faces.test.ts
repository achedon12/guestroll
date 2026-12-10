import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import yauzl from "yauzl";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { freshEnv } from "../helpers/env";

// Public-domain official portraits (see tests/fixtures/faces/README.md).
const fixture = (name: string) => fs.readFileSync(path.join(__dirname, "../fixtures/faces", `${name}.jpg`));

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
afterEach(() => env?.cleanup());
afterAll(async () => {
  const { faceEngine } = await import("@/lib/faces/engine");
  await faceEngine.stop();
});

/** A "group photo": the portraits side by side, each `width` px wide, darker and recompressed. */
async function group(names: string[], width: number): Promise<Buffer> {
  const tiles = await Promise.all(names.map((n) => sharp(fixture(n)).resize(width).modulate({ brightness: 0.85 }).jpeg({ quality: 70 }).toBuffer()));
  const height = Math.round(width * 1.5) + 80;
  return sharp({ create: { width: names.length * (width + 20) + 40, height, channels: 3, background: "#556677" } })
    .composite(tiles.map((input, i) => ({ input, left: 20 + i * (width + 20), top: 40 })))
    .jpeg({ quality: 80 })
    .toBuffer();
}

describe("face prints", () => {
  it("matches a person across years, and nobody else", async () => {
    const { photoPrints, selfiePrint } = await import("@/lib/faces/engine");
    const { similarity, MATCH_THRESHOLD } = await import("@/lib/faces/geometry");
    const selfie = await selfiePrint(fixture("biden-2021"));
    expect(selfie.ok).toBe(true);
    if (!selfie.ok) return;
    const print = async (name: string) => {
      const prints = await photoPrints(fixture(name));
      expect(prints).toHaveLength(1);
      return prints[0];
    };
    expect(similarity(selfie.print, await print("biden-2013"))).toBeGreaterThanOrEqual(MATCH_THRESHOLD);
    for (const other of ["harris-2017", "harris-2021", "pence-2017", "obama-2012"]) {
      expect(similarity(selfie.print, await print(other))).toBeLessThan(MATCH_THRESHOLD);
    }
    const harris = await selfiePrint(fixture("harris-2021"));
    expect(harris.ok && similarity(harris.print, await print("harris-2017"))).toBeGreaterThanOrEqual(MATCH_THRESHOLD);
  });

  it("finds every face of a group photo, the right one matching", async () => {
    const { photoPrints, selfiePrint } = await import("@/lib/faces/engine");
    const { similarity, MATCH_THRESHOLD } = await import("@/lib/faces/geometry");
    const prints = await photoPrints(await group(["pence-2017", "harris-2017", "biden-2013", "obama-2012"], 240));
    expect(prints).toHaveLength(4);
    const selfie = await selfiePrint(fixture("biden-2021"));
    if (!selfie.ok) throw new Error("no selfie face");
    const matching = prints.filter((p) => similarity(selfie.print, p) >= MATCH_THRESHOLD);
    expect(matching).toHaveLength(1);
  });

  it("refuses a selfie without a face, or with several", async () => {
    const { selfiePrint } = await import("@/lib/faces/engine");
    const blank = await sharp({ create: { width: 600, height: 800, channels: 3, background: "#c8b49a" } }).jpeg().toBuffer();
    expect(await selfiePrint(blank)).toEqual({ ok: false, reason: "no_face" });
    expect(await selfiePrint(await group(["biden-2021", "harris-2021"], 300))).toEqual({ ok: false, reason: "several_faces" });
  });

  it("keeps time and memory per photo within bounds", async () => {
    const { photoPrints } = await import("@/lib/faces/engine");
    const photo = await group(["pence-2017", "harris-2017", "biden-2013", "obama-2012"], 360);
    await photoPrints(photo); // models loaded
    const rounds = 3;
    const start = performance.now();
    for (let i = 0; i < rounds; i++) await photoPrints(photo);
    const perPhoto = (performance.now() - start) / rounds;
    const rss = process.memoryUsage().rss / 1024 / 1024;
    console.info(`[faces] 4-face photo: ${perPhoto.toFixed(0)} ms, process RSS ${rss.toFixed(0)} MB`);
    // Generous, for slow CI runners: about 0.7 s on a laptop.
    expect(perPhoto).toBeLessThan(10_000);
  });
});

function zipNames(file: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) return reject(error);
      const names: string[] = [];
      zip.on("entry", (entry: yauzl.Entry) => {
        names.push(entry.fileName);
        zip.readEntry();
      });
      zip.on("end", () => resolve(names));
      zip.on("error", reject);
      zip.readEntry();
    });
  });
}

describe("find my photos", () => {
  const DAY = 86_400_000;

  async function setup(extra: Record<string, string> = {}) {
    env = await freshEnv({ FACE_SEARCH: "true", ...extra });
    const events = await import("@/lib/events");
    const photos = await import("@/lib/photos");
    const files = await import("@/lib/storage/files");
    const { processPhoto } = await import("@/lib/images/process");
    const faces = await import("@/lib/faces");
    const store = await import("@/lib/faces/store");
    const engine = await import("@/lib/faces/engine");
    const event = events.createEvent({ name: "Wedding", sharedAlbum: "during" });
    let n = 0;
    const add = async (input: Buffer, status: "visible" | "pending" = "visible", guestId = "someone") => {
      const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
      const processed = await processPhoto(input);
      await files.writePhotoFiles(event.id, id, processed.files);
      return photos.insertPhoto({ id, eventId: event.id, guestId, guestName: null, width: processed.width, height: processed.height, bytes: 1, status });
    };
    const selfie = async (name: string) => {
      const result = await engine.selfiePrint(fixture(name));
      if (!result.ok) throw new Error(`no face in ${name}`);
      return result.print;
    };
    const guest = { guestId: "guest-1", unlocked: [event.id] };
    const current = () => events.getEventById(event.id)!;
    return { events, photos, faces, store, event, add, selfie, guest, current };
  }

  it("indexes new visible photos, the earlier ones on request, and finds the guest in them", async () => {
    const { faces, store, event, add, selfie, guest, current, photos } = await setup();
    const earlier = await add(fixture("biden-2013"));
    // Sent "before": the search is turned on a moment later.
    // Photos carry whole seconds: the search starts in the next one.
    await new Promise((r) => setTimeout(r, 1010 - (Date.now() % 1000)));
    faces.setFaceSearch(event.id, true);
    const later = await add(await group(["pence-2017", "biden-2013", "harris-2017"], 240));
    const pending = await add(fixture("biden-2013"), "pending");
    const other = await add(fixture("obama-2012"));
    await faces.runFaceIndexing();

    let status = faces.faceStatus(current());
    expect(status).toMatchObject({ enabled: true, indexing: true, photos: 2, indexed: 2, faces: 4, earlier: 1 });
    expect(store.indexedPhotoIds(event.id).has(pending.id)).toBe(false);
    expect(faces.searchFaces(current(), await selfie("biden-2021"), guest).map((p) => p.id)).toEqual([later.id]);

    faces.indexExistingPhotos(event.id);
    await faces.runFaceIndexing();
    status = faces.faceStatus(current());
    expect(status).toMatchObject({ photos: 3, indexed: 3, earlier: 0, backfill: true });
    expect(new Set(faces.searchFaces(current(), await selfie("biden-2021"), guest).map((p) => p.id))).toEqual(new Set([earlier.id, later.id]));
    // Approved later: indexed then, and found.
    photos.setPhotoStatus([pending.id], event.id, "visible");
    await faces.runFaceIndexing();
    expect(faces.searchFaces(current(), await selfie("biden-2021"), guest)).toHaveLength(3);
    expect(faces.searchFaces(current(), await selfie("harris-2021"), guest).map((p) => p.id)).toEqual([later.id]);
    expect(faces.searchFaces(current(), await selfie("pence-2017"), guest).map((p) => p.id)).toEqual([later.id]);
    expect(faces.searchFaces(current(), await selfie("obama-2012"), guest).map((p) => p.id)).toEqual([other.id]);
  });

  it("shows only what the guest may see, and forgets hidden and deleted photos", async () => {
    const { faces, store, event, add, selfie, guest, current, photos, events } = await setup();
    faces.setFaceSearch(event.id, true);
    const a = await add(fixture("biden-2013"));
    const b = await add(await group(["biden-2013", "pence-2017"], 240));
    await faces.runFaceIndexing();
    const print = await selfie("biden-2021");
    expect(faces.searchFaces(current(), print, guest)).toHaveLength(2);

    photos.setPhotoStatus([a.id], event.id, "hidden");
    expect(store.indexedPhotoIds(event.id).has(a.id)).toBe(false);
    expect(faces.searchFaces(current(), print, guest).map((p) => p.id)).toEqual([b.id]);

    // The album no longer shared: nothing is analysed, the prints go.
    events.updateEvent(event.id, { sharedAlbum: "off" });
    faces.purgeFaces();
    expect(store.eventPrints(event.id)).toHaveLength(0);
    // Shared after the event: indexed while it runs, searchable only once it ended.
    events.updateEvent(event.id, { sharedAlbum: "after" });
    await faces.runFaceIndexing();
    expect(store.indexedPhotoIds(event.id).has(b.id)).toBe(true);
    const { canSearchFaces } = await import("@/lib/policy");
    expect(canSearchFaces(current(), guest, { enabled: true, keepDays: 7 })).toBe(false);
    // The hosts are told why guests don't see it yet.
    expect(faces.faceStatus(current())).toMatchObject({ indexing: true, afterEvent: true });

    await photos.deletePhotos([b.id], event.id);
    expect(store.eventPrints(event.id)).toHaveLength(0);
  });

  it("analyses a photo sent while a run is under way, without waiting for the next minute", async () => {
    const { faces, store, event, add } = await setup();
    faces.setFaceSearch(event.id, true);
    await new Promise((r) => setTimeout(r, 1010 - (Date.now() % 1000)));
    const first = await add(fixture("biden-2013"));
    const running = faces.runFaceIndexing();
    const second = await add(fixture("pence-2017"));
    faces.kickFaceIndexing();
    await running;
    await vi.waitFor(() => expect(store.indexedPhotoIds(event.id)).toEqual(new Set([first.id, second.id])), { timeout: 10_000 });
  });

  it("never forgets another event's prints, whatever ids the hosts of one event send", async () => {
    const { events, photos, faces, store, event } = await setup();
    const other = events.createEvent({ name: "Other party", sharedAlbum: "during" });
    faces.setFaceSearch(event.id, true);
    faces.setFaceSearch(other.id, true);
    const theirs = photos.insertPhoto({ id: "00000000-0000-4000-8000-0000000000ff", eventId: other.id, guestId: "g", guestName: null, width: 10, height: 10, bytes: 1, status: "visible" });
    store.savePhotoPrints(other.id, theirs.id, [new Float32Array(128).fill(0.1)]);

    // The other event's photo id, sent to this event's moderation and deletion.
    expect(photos.setPhotoStatus([theirs.id], event.id, "hidden")).toBe(0);
    expect(photos.setPhotoStatus([theirs.id], event.id, "pending")).toBe(0);
    expect(await photos.deletePhotos([theirs.id], event.id)).toBe(0);
    expect(await photos.deleteGuestPhoto(theirs.id, event.id, "g")).toBe(false);
    expect(store.forgetPhotos(event.id, [theirs.id])).toBe(0);
    faces.purgeFaces();
    expect(store.eventPrints(other.id)).toHaveLength(1);
    expect(store.indexedPhotoIds(other.id).has(theirs.id)).toBe(true);

    // Its own hosts can.
    photos.setPhotoStatus([theirs.id], other.id, "hidden");
    expect(store.eventPrints(other.id)).toHaveLength(0);
  });

  it("deletes every print when the hosts turn it off, the event is deleted, or the instance stops allowing it", async () => {
    const { faces, store, event, add, events } = await setup();
    faces.setFaceSearch(event.id, true);
    await add(fixture("harris-2017"));
    await faces.runFaceIndexing();
    expect(fs.existsSync(store.facesDbFile())).toBe(true);
    expect(store.eventPrints(event.id)).toHaveLength(1);

    faces.setFaceSearch(event.id, false);
    // The last event using it: the file itself is gone.
    expect(fs.existsSync(store.facesDbFile())).toBe(false);

    faces.setFaceSearch(event.id, true);
    faces.indexExistingPhotos(event.id);
    await faces.runFaceIndexing();
    expect(store.eventPrints(event.id)).toHaveLength(1);
    await events.deleteEvent(event.id);
    expect(fs.existsSync(store.facesDbFile())).toBe(false);

    // FACE_SEARCH turned off on a later start: the next pass deletes what an event kept.
    const second = events.createEvent({ name: "Second", sharedAlbum: "during" });
    faces.setFaceSearch(second.id, true);
    store.savePhotoPrints(second.id, "p", [new Float32Array(128).fill(0.1)]);
    vi.stubEnv("FACE_SEARCH", "false");
    vi.resetModules();
    const again = await import("@/lib/faces");
    expect(again.purgeFaces()).toMatchObject({ events: 1 });
    expect(fs.existsSync(store.facesDbFile())).toBe(false);
  });

  it("deletes the prints a few days after the event ends", async () => {
    const { faces, store, event, add, current } = await setup({ FACE_SEARCH_KEEP_DAYS: "3" });
    const endedAt = Date.now();
    const { getDb } = await import("@/lib/db/client");
    const { events: table } = await import("@/lib/db/schema");
    const { eq } = await import("drizzle-orm");
    faces.setFaceSearch(event.id, true);
    await add(fixture("pence-2017"));
    await faces.runFaceIndexing();
    getDb().update(table).set({ endedAt }).where(eq(table.id, event.id)).run();
    expect(faces.purgeFaces(endedAt + 2 * DAY)).toMatchObject({ events: 0 });
    expect(store.eventPrints(event.id)).toHaveLength(1);
    expect(faces.faceStatus(current(), endedAt + 2 * DAY).expiresAt).toBe(endedAt + 3 * DAY);
    expect(faces.purgeFaces(endedAt + 3 * DAY)).toMatchObject({ events: 1 });
    expect(fs.existsSync(store.facesDbFile())).toBe(false);
    // And it never starts again for that event.
    expect(await faces.runFaceIndexing(50_000, () => endedAt + 4 * DAY)).toBe(0);
  });

  it("never puts a print in a backup, and a restore forgets them", async () => {
    const { faces, store, event, add } = await setup({ SESSION_SECRET: "" });
    faces.setFaceSearch(event.id, true);
    await add(fixture("biden-2013"));
    await faces.runFaceIndexing();
    expect(store.eventPrints(event.id)).toHaveLength(1);
    const { writeBackupFile, restoreBackup } = await import("@/lib/backup");
    const { file } = await writeBackupFile();
    const names = await zipNames(file);
    expect(names).toContain("guestroll.db");
    expect(names.some((n) => /face/i.test(n))).toBe(false);
    // The main database never held a print: they live in faces.db only.
    expect(fs.readFileSync(path.join(env!.dir, "guestroll.db")).includes("face_prints")).toBe(false);
    await restoreBackup(file);
    expect(fs.existsSync(store.facesDbFile())).toBe(false);
  });
});
