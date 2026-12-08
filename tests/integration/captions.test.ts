import yauzl from "yauzl";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => (env = await freshEnv()));
afterEach(() => env.cleanup());

type Status = "visible" | "pending" | "hidden";

async function setup() {
  const events = await import("@/lib/events");
  const photos = await import("@/lib/photos");
  const { getDb } = await import("@/lib/db/client");
  const schema = await import("@/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  let clock = 1_760_000_000_000;
  const add = (eventId: string, guestId: string, over: { status?: Status; caption?: string | null; captionStatus?: Status | null; guestName?: string | null } = {}) => {
    const row = photos.insertPhoto({ id: crypto.randomUUID(), eventId, guestId, guestName: over.guestName === undefined ? guestId : over.guestName, width: 1, height: 1, bytes: 1, status: over.status ?? "visible", caption: over.caption, captionStatus: over.captionStatus });
    getDb().update(schema.photos).set({ createdAt: (clock += 1000) }).where(eq(schema.photos.id, row.id)).run();
    return { ...row, createdAt: clock };
  };
  const reload = (id: string) => photos.getPhoto(id)!;
  return { events, photos, add, reload };
}

describe("a guest's caption", () => {
  it("is written, changed and removed by its author only, never on another guest's photo", async () => {
    const { events, photos, add, reload } = await setup();
    const event = events.createEvent({ name: "Party" });
    const mine = add(event.id, "alice");

    expect(photos.setGuestCaption(mine, "Uncle Tom's speech", "visible")?.caption).toBe("Uncle Tom's speech");
    expect(reload(mine.id)).toMatchObject({ caption: "Uncle Tom's speech", captionStatus: "visible" });
    expect(photos.setGuestCaption(mine, "The cake", "visible")?.caption).toBe("The cake");
    // Bob passing Alice's photo id: matched on the guest too, nothing changes.
    expect(photos.setGuestCaption({ ...mine, guestId: "bob" }, "Mine now", "visible")).toBeUndefined();
    expect(photos.setGuestCaption({ ...mine, eventId: events.createEvent({ name: "Other" }).id }, "Elsewhere", "visible")).toBeUndefined();
    expect(reload(mine.id).caption).toBe("The cake");

    expect(photos.setGuestCaption(mine, null, "visible")).toMatchObject({ caption: null, captionStatus: null });
  });

  it("waits for the hosts in pre-moderation, and saving the same text again doesn't send it back for approval", async () => {
    const { events, photos, add, reload } = await setup();
    const event = events.createEvent({ name: "Checked", moderation: "pre" });
    const photo = add(event.id, "alice", { status: "pending" });
    photos.setGuestCaption(photo, "Hello", "pending");
    expect(reload(photo.id).captionStatus).toBe("pending");

    // Approving the photo approves the caption the hosts were shown with it.
    expect(photos.setPhotoStatus([photo.id], event.id, "visible", new Map([[photo.id, "Hello"]]))).toBe(1);
    expect(reload(photo.id)).toMatchObject({ status: "visible", captionStatus: "visible" });

    expect(photos.setGuestCaption(photo, "Hello", "pending")?.captionStatus).toBe("visible");
    // A new text waits again; the photo stays visible.
    expect(photos.setGuestCaption(photo, "Hello again", "pending")).toMatchObject({ status: "visible", captionStatus: "pending" });
    // Hiding the photo leaves the caption's own state alone.
    photos.setPhotoStatus([photo.id], event.id, "hidden");
    expect(reload(photo.id).captionStatus).toBe("pending");
    // Shown again (the undo of that hide), or "approved" while visible: the new words still wait for a look.
    photos.setPhotoStatus([photo.id], event.id, "visible", new Map([[photo.id, "Hello again"]]));
    photos.setPhotoStatus([photo.id], event.id, "visible", new Map([[photo.id, "Hello again"]]));
    expect(reload(photo.id)).toMatchObject({ status: "visible", captionStatus: "pending" });
  });

  it("changed after the hosts loaded the queue, is not approved with its photo, nor by the caption's own approval", async () => {
    const { events, photos, add, reload } = await setup();
    const event = events.createEvent({ name: "Checked", moderation: "pre" });
    const photo = add(event.id, "alice", { status: "pending", caption: "Lovely evening", captionStatus: "pending" });
    const other = add(event.id, "bob", { status: "pending", caption: "Cheers", captionStatus: "pending" });
    // What the hosts' screen shows.
    const shown = new Map([[photo.id, reload(photo.id).caption!], [other.id, reload(other.id).caption!]]);
    // The guest changes the words before the hosts' click lands.
    photos.setGuestCaption(photo, "Something rude", "pending");

    expect(photos.changePhotoStatus([photo.id, other.id], event.id, "visible", shown)).toEqual({ changed: 2, captionsApproved: [other.id] });
    expect(reload(photo.id)).toMatchObject({ status: "visible", caption: "Something rude", captionStatus: "pending" });
    expect(reload(other.id)).toMatchObject({ status: "visible", captionStatus: "visible" });
    expect(photos.countPhotosByFilter(event.id, 0).captions).toBe(1);
    // An approval that names no caption approves none.
    const third = add(event.id, "carol", { status: "pending", caption: "Unseen", captionStatus: "pending" });
    photos.setPhotoStatus([third.id], event.id, "visible");
    expect(reload(third.id).captionStatus).toBe("pending");

    // Approving the caption alone takes the words read too.
    expect(photos.setHostCaption(event.id, photo.id, { status: "visible", seen: "Lovely evening" })).toBeUndefined();
    expect(reload(photo.id).captionStatus).toBe("pending");
    expect(photos.setHostCaption(event.id, photo.id, { status: "visible", seen: "Something rude" })?.captionStatus).toBe("visible");
  });

  it("can't be written over once the hosts hid or removed it, nor on a hidden photo", async () => {
    const { events, photos, add, reload } = await setup();
    const event = events.createEvent({ name: "Party" });
    const photo = add(event.id, "alice", { caption: "Rude words", captionStatus: "visible" });

    photos.setHostCaption(event.id, photo.id, { status: "hidden" });
    expect(photos.setGuestCaption(photo, "Nicer words", "visible")).toBeUndefined();
    expect(photos.setGuestCaption(photo, null, "visible")).toBeUndefined();
    expect(reload(photo.id)).toMatchObject({ caption: "Rude words", captionStatus: "hidden" });

    photos.setHostCaption(event.id, photo.id, { remove: true });
    expect(reload(photo.id)).toMatchObject({ caption: null, captionStatus: "hidden" });
    expect(photos.setGuestCaption(photo, "Try again", "visible")).toBeUndefined();

    const hiddenPhoto = add(event.id, "alice", { status: "hidden" });
    expect(photos.setGuestCaption(hiddenPhoto, "Hello", "visible")).toBeUndefined();
  });
});

describe("the hosts' hand on captions", () => {
  it("writes, hides, shows and removes, without touching the photo", async () => {
    const { events, photos, add, reload } = await setup();
    const event = events.createEvent({ name: "Party" });
    const photo = add(event.id, "alice", { status: "pending", caption: "Hi", captionStatus: "pending" });

    expect(photos.setHostCaption(event.id, photo.id, { caption: "Fixed typo" })).toMatchObject({ caption: "Fixed typo", captionStatus: "visible", status: "pending" });
    expect(photos.setHostCaption(event.id, photo.id, { status: "hidden" })).toMatchObject({ caption: "Fixed typo", captionStatus: "hidden" });
    expect(photos.setHostCaption(event.id, photo.id, { status: "visible", seen: "Fixed typo" })?.captionStatus).toBe("visible");
    expect(photos.setHostCaption(event.id, photo.id, { remove: true })).toMatchObject({ caption: null, captionStatus: "hidden", status: "pending" });
    // Nothing to hide or show any more.
    expect(photos.setHostCaption(event.id, photo.id, { status: "visible", seen: "Fixed typo" })).toBeUndefined();
    // Their own words: visible at once, and theirs to change, never the guest's.
    expect(photos.setHostCaption(event.id, photo.id, { caption: "From the hosts" })).toMatchObject({ captionStatus: "visible", captionByHost: true });
    expect(photos.setGuestCaption(photo, "Back to me", "visible")).toBeUndefined();
    expect(photos.setGuestCaption(photo, null, "visible")).toBeUndefined();
    expect(reload(photo.id).caption).toBe("From the hosts");
    expect(photos.toPhotoDto(reload(photo.id), { guestId: "alice" }, undefined, event).captionEditable).toBe(false);
    // Hidden, shown again: still theirs.
    photos.setHostCaption(event.id, photo.id, { status: "hidden" });
    photos.setHostCaption(event.id, photo.id, { status: "visible", seen: "From the hosts" });
    expect(photos.setGuestCaption(photo, "Back to me", "visible")).toBeUndefined();

    // Another event's photo id does nothing.
    const other = events.createEvent({ name: "Other" });
    expect(photos.setHostCaption(other.id, photo.id, { remove: true })).toBeUndefined();
    expect(reload(photo.id).caption).toBe("From the hosts");
  });
});

describe("captions in lists and counts", () => {
  it("leave the photo counts as they were, and count the ones waiting", async () => {
    const { events, photos, add } = await setup();
    const event = events.createEvent({ name: "Party" });
    add(event.id, "a");
    add(event.id, "b", { status: "pending" });
    add(event.id, "c", { status: "hidden" });
    const before = photos.countPhotosByFilter(event.id, 0);
    expect(before.captions).toBe(0);

    // Newest first: c (hidden), b (pending), a.
    const [c, b, a] = photos.listPhotos(event, "album");
    expect(photos.setGuestCaption(c, "never stored", "pending")).toBeUndefined();
    photos.setGuestCaption(b, "waiting", "pending");
    photos.setGuestCaption(a, "shown", "visible");
    const after = photos.countPhotosByFilter(event.id, 0);
    expect({ ...after, captions: 0 }).toEqual(before);
    expect(after.captions).toBe(1);
    expect(photos.countGuestPhotos(event.id, "a")).toBe(1);
    expect(photos.countVisiblePhotos(event.id)).toBe(1);

    // A hidden photo's waiting caption shows nowhere: it doesn't wait for the hosts either.
    const gone = add(event.id, "d", { status: "hidden", caption: "Under a hidden photo", captionStatus: "pending" });
    expect(photos.countPhotosByFilter(event.id, 0).captions).toBe(1);
    expect(photos.listPhotos(event, "album", { captions: true }).map((p) => p.id)).not.toContain(gone.id);
    expect(photos.listPhotoIds(event, { captions: true }, 100).map((p) => p.id)).not.toContain(gone.id);
  });

  it("lists the captions to approve, and their ids for a whole selection", async () => {
    const { events, photos, add } = await setup();
    const event = events.createEvent({ name: "Party" });
    const waiting = add(event.id, "a", { caption: "x", captionStatus: "pending" });
    add(event.id, "b", { caption: "y", captionStatus: "visible" });
    add(event.id, "c");
    expect(photos.listPhotos(event, "album", { captions: true }).map((p) => p.id)).toEqual([waiting.id]);
    expect(photos.listPhotoIds(event, { captions: true }, 100).map((p) => p.id)).toEqual([waiting.id]);
  });

  it("is never writable from the photo booth, even on the booth's own photos", async () => {
    const { events, photos, add } = await setup();
    const event = events.createEvent({ name: "Party" });
    const shot = add(event.id, "booth-guest", { caption: "Before the booth was set up", captionStatus: "visible" });
    const dto = (booth: boolean) => photos.toPhotoDto(shot, { guestId: "booth-guest", booth }, undefined, event);
    expect(dto(false).captionEditable).toBe(true);
    expect(dto(true).captionEditable).toBe(false);
  });

  it("shows each viewer what they may read", async () => {
    const { events, photos, add } = await setup();
    const event = events.createEvent({ name: "Party", sharedAlbum: "during" });
    const shown = add(event.id, "alice", { caption: "Shown", captionStatus: "visible" });
    const waiting = add(event.id, "alice", { caption: "Waiting", captionStatus: "pending" });
    const hidden = add(event.id, "alice", { caption: "Hidden", captionStatus: "hidden" });
    const removed = add(event.id, "alice", { caption: null, captionStatus: "hidden" });
    const rows = [shown, waiting, hidden, removed];
    const pick = (dto: ReturnType<typeof photos.toPhotoDto>) => [dto.caption, dto.captionStatus, dto.captionEditable];

    const alice = rows.map((p) => pick(photos.toPhotoDto(p, { guestId: "alice" }, undefined, event)));
    expect(alice).toEqual([
      ["Shown", "visible", true],
      ["Waiting", "pending", true],
      [undefined, undefined, false],
      [undefined, undefined, false],
    ]);
    const bob = rows.map((p) => pick(photos.toPhotoDto(p, { guestId: "bob" }, undefined, event)));
    expect(bob).toEqual([["Shown", undefined, undefined], [undefined, undefined, undefined], [undefined, undefined, undefined], [undefined, undefined, undefined]]);
    const link = rows.map((p) => photos.toPhotoDto(p, {}, undefined, event).caption);
    expect(link).toEqual(["Shown", undefined, undefined, undefined]);
    const host = rows.map((p) => pick(photos.toPhotoDto(p, { admin: { all: false, eventIds: [event.id] } })));
    expect(host).toEqual([
      ["Shown", "visible", undefined],
      ["Waiting", "pending", undefined],
      ["Hidden", "hidden", undefined],
      // Removed: no text, but the hosts learn it is locked.
      [undefined, "hidden", undefined],
    ]);
    // Without the event's setting at hand, a guest reads none (a caller that forgot it shows nothing).
    expect(photos.toPhotoDto(shown, { guestId: "bob" }).caption).toBeUndefined();

    const off = events.updateEvent(event.id, { guestCaptions: false })!;
    expect(photos.toPhotoDto(shown, { guestId: "bob" }, undefined, off).caption).toBeUndefined();
    expect(pick(photos.toPhotoDto(shown, { guestId: "alice" }, undefined, off))).toEqual([undefined, undefined, false]);
    expect(photos.toPhotoDto(shown, { admin: { all: true } }, undefined, off).caption).toBe("Shown");
    expect(events.toPublicEvent(off).captions).toBe(false);
    expect(events.toPublicEvent(event).captions).toBe(true);
  });

  it("are on for new events, and copied with the event's other settings", async () => {
    const { events } = await setup();
    const event = events.getEventById(events.createEvent({ name: "Party" }).id)!;
    expect(event.guestCaptions).toBe(true);
    const off = events.updateEvent(event.id, { guestCaptions: false })!;
    expect(off.guestCaptions).toBe(false);
  });
});

/** Every entry of a ZIP, read back the way an unzip tool reads it. */
function unzip(zip: Buffer): Promise<{ name: string; body: Buffer }[]> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(zip, { lazyEntries: true }, (error, file) => {
      if (error || !file) return reject(error);
      const out: { name: string; body: Buffer }[] = [];
      file.on("error", reject);
      file.on("end", () => resolve(out));
      file.on("entry", (entry: yauzl.Entry) => {
        file.openReadStream(entry, (err, stream) => {
          if (err || !stream) return reject(err);
          const chunks: Buffer[] = [];
          stream.on("data", (chunk: Buffer) => chunks.push(chunk));
          stream.on("end", () => {
            out.push({ name: entry.fileName, body: Buffer.concat(chunks) });
            file.readEntry();
          });
        });
      });
      file.readEntry();
    });
  });
}

describe("captions in the ZIP", () => {
  it("go in captions.csv: approved ones only, named as in the ZIP, formulas kept as text", async () => {
    const { events, photos, add } = await setup();
    const { writePhotoFiles } = await import("@/lib/storage/files");
    const { archiveResponse, captionsCsv, placeFolders } = await import("@/lib/archive");
    const event = events.createEvent({ name: "Party" });
    const rows = [
      add(event.id, "a", { guestName: "Léa", caption: 'Tonton "Tom" 🥂, speech', captionStatus: "visible" }),
      add(event.id, "b", { guestName: null }),
      add(event.id, "c", { guestName: "=cmd", caption: "=HYPERLINK(\"http://evil\")", captionStatus: "visible" }),
      add(event.id, "d", { caption: "not yet", captionStatus: "pending" }),
      add(event.id, "e", { caption: "rude", captionStatus: "hidden" }),
    ];
    for (const row of rows) await writePhotoFiles(event.id, row.id, { original: Buffer.from(`jpeg-${row.id}`), display: Buffer.from("d"), thumb: Buffer.from("t") });
    const listed = photos.listForArchive(event.id, "all");

    const csv = captionsCsv(listed)!;
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).trimEnd().split("\r\n");
    expect(lines).toEqual([
      '"file","name","caption"',
      `"0001-lea-${rows[0].id.slice(0, 8)}.jpg","Léa","Tonton ""Tom"" 🥂, speech"`,
      `"0003-cmd-${rows[2].id.slice(0, 8)}.jpg","'=cmd","'=HYPERLINK(""http://evil"")"`,
    ]);
    expect(captionsCsv(listed.filter((p) => p.captionStatus !== "visible"))).toBeNull();

    const entries = await unzip(Buffer.from(await archiveResponse(event, listed, undefined, { captions: true }).arrayBuffer()));
    expect(entries.map((e) => e.name)[0]).toBe("captions.csv");
    expect(entries.filter((e) => e.name.endsWith(".jpg"))).toHaveLength(5);
    expect(entries[0].body.toString("utf8")).toBe(csv);
    // In a ZIP with a folder per place, the file column is the path in the ZIP.
    const folders = placeFolders([], "no-place");
    const foldered = await unzip(Buffer.from(await archiveResponse(event, listed, undefined, { captions: true, folders }).arrayBuffer()));
    const paths = foldered.filter((e) => e.name.endsWith(".jpg")).map((e) => e.name);
    const csvPaths = foldered[0].body.toString("utf8").slice(1).trimEnd().split("\r\n").slice(1).map((line) => JSON.parse(line.split(",")[0]) as string);
    expect(csvPaths).toHaveLength(2);
    for (const path of csvPaths) expect(paths).toContain(path);
    expect(csvPaths[0]).toMatch(/^no-place\//);
    // Without captions asked for (a link to an event with captions off), no file.
    const plain = await unzip(Buffer.from(await archiveResponse(event, listed).arrayBuffer()));
    expect(plain.map((e) => e.name)).not.toContain("captions.csv");
  });
});
