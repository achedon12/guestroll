import crypto from "node:crypto";
import fs from "node:fs";
import { Readable } from "node:stream";
import yauzl from "yauzl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => {
  env = await freshEnv();
});
afterEach(() => env.cleanup());

/** Entry names from a ZIP's central directory (signature 0x02014b50). */
function zipEntries(zip: Buffer): string[] {
  const names: string[] = [];
  for (let i = 0; i < zip.length - 46; i++) {
    if (zip.readUInt32LE(i) !== 0x02014b50) continue;
    const length = zip.readUInt16LE(i + 28);
    names.push(zip.subarray(i + 46, i + 46 + length).toString("utf8"));
  }
  return names;
}

interface Unzipped {
  name: string;
  size: number;
  /** 0 = stored, 8 = deflated. */
  method: number;
  body: Buffer;
}

/**
 * Opens the ZIP the way an unzip tool does (central directory, then every
 * entry read back, CRC checked by yauzl), so a malformed archive fails here.
 */
function unzip(zip: Buffer): Promise<Unzipped[]> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(zip, { lazyEntries: true }, (error, file) => {
      if (error || !file) return reject(error);
      const out: Unzipped[] = [];
      file.on("error", reject);
      file.on("end", () => resolve(out));
      file.on("entry", (entry: yauzl.Entry) => {
        file.openReadStream(entry, (err, stream) => {
          if (err || !stream) return reject(err);
          const chunks: Buffer[] = [];
          stream.on("data", (chunk: Buffer) => chunks.push(chunk));
          stream.on("error", reject);
          stream.on("end", () => {
            out.push({ name: entry.fileName, size: entry.uncompressedSize, method: entry.compressionMethod, body: Buffer.concat(chunks) });
            file.readEntry();
          });
        });
      });
      file.readEntry();
    });
  });
}

describe("archiveResponse", () => {
  it("streams every photo, numbered in order, named after the guest", async () => {
    const { createEvent } = await import("@/lib/events");
    const { insertPhoto, listForArchive } = await import("@/lib/photos");
    const { writePhotoFiles } = await import("@/lib/storage/files");
    const { newId } = await import("@/lib/security/ids");
    const { archiveResponse } = await import("@/lib/archive");

    const event = createEvent({ name: "Julie & Thomas" });
    for (const [name, status] of [["Léa", "visible"], [null, "visible"], ["Hidden", "hidden"]] as const) {
      const id = newId();
      await writePhotoFiles(event.id, id, { original: Buffer.from(`jpeg-${id}`), display: Buffer.from("d"), thumb: Buffer.from("t") });
      insertPhoto({ id, eventId: event.id, guestId: "g", guestName: name, width: 1, height: 1, bytes: 1, status });
      await new Promise((r) => setTimeout(r, 3));
    }

    const res = archiveResponse(event, listForArchive(event.id, "visible"));
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toContain('filename="julie-thomas.zip"');
    const names = zipEntries(Buffer.from(await res.arrayBuffer()));
    expect(names).toHaveLength(2);
    expect(names[0]).toMatch(/^0001-lea-[0-9a-f]{8}\.jpg$/);
    expect(names[1]).toMatch(/^0002-guest-[0-9a-f]{8}\.jpg$/);

    const all = archiveResponse(event, listForArchive(event.id, "all"));
    expect(zipEntries(Buffer.from(await all.arrayBuffer()))).toHaveLength(3);
  });

  it("produces a ZIP that opens, with every photo's exact bytes, stored uncompressed", async () => {
    const { createEvent } = await import("@/lib/events");
    const { insertPhoto, listForArchive } = await import("@/lib/photos");
    const { writePhotoFiles } = await import("@/lib/storage/files");
    const { newId } = await import("@/lib/security/ids");
    const { archiveResponse } = await import("@/lib/archive");

    const event = createEvent({ name: "Sizes" });
    // Sizes around the 64 KB stream chunk, and an empty file.
    const originals = [0, 1, 65_535, 65_536, 300_001].map((size) => crypto.randomBytes(size));
    for (const original of originals) {
      const id = newId();
      await writePhotoFiles(event.id, id, { original, display: Buffer.from("d"), thumb: Buffer.from("t") });
      insertPhoto({ id, eventId: event.id, guestId: "g", guestName: "Ana", width: 1, height: 1, bytes: original.length, status: "visible" });
      await new Promise((r) => setTimeout(r, 3));
    }

    const res = archiveResponse(event, listForArchive(event.id, "visible"));
    const entries = await unzip(Buffer.from(await res.arrayBuffer()));
    expect(entries.map((e) => e.name)).toEqual(originals.map((_, i) => expect.stringMatching(new RegExp(`^000${i + 1}-ana-[0-9a-f]{8}\\.jpg$`))));
    for (const [i, entry] of entries.entries()) {
      expect(entry.size).toBe(originals[i].length);
      expect(entry.method).toBe(0);
      expect(entry.body.equals(originals[i])).toBe(true);
    }
  });
});

describe("archiveResponse with the originals", () => {
  it("holds each photo without the frame the server drew, and the others as stored", async () => {
    const { createEvent } = await import("@/lib/events");
    const { hasUnframedPhotos, insertPhoto, listForArchive } = await import("@/lib/photos");
    const { writePhotoFiles } = await import("@/lib/storage/files");
    const { newId } = await import("@/lib/security/ids");
    const { archiveResponse } = await import("@/lib/archive");

    const event = createEvent({ name: "Framed" });
    expect(hasUnframedPhotos(event.id)).toBe(false);
    // Framed by the server, with the photo as sent beside it.
    const framedId = newId();
    await writePhotoFiles(event.id, framedId, { original: Buffer.from("framed"), display: Buffer.from("d"), thumb: Buffer.from("t") }, Buffer.from("as-sent"));
    insertPhoto({ id: framedId, eventId: event.id, guestId: "g", guestName: "Léa", width: 1, height: 1, bytes: 6, status: "visible", unframed: true });
    await new Promise((r) => setTimeout(r, 3));
    // Framed on the phone by an older page: only the framed file exists.
    const oldId = newId();
    await writePhotoFiles(event.id, oldId, { original: Buffer.from("framed-on-phone"), display: Buffer.from("d"), thumb: Buffer.from("t") });
    insertPhoto({ id: oldId, eventId: event.id, guestId: "g", guestName: "Tom", width: 1, height: 1, bytes: 15, status: "visible" });
    expect(hasUnframedPhotos(event.id)).toBe(true);

    const rows = listForArchive(event.id, "visible");
    const framed = await unzip(Buffer.from(await archiveResponse(event, rows).arrayBuffer()));
    expect(framed.map((e) => e.body.toString())).toEqual(["framed", "framed-on-phone"]);

    const res = archiveResponse(event, rows, "originals", { originals: true });
    expect(res.headers.get("content-disposition")).toContain('filename="framed-originals.zip"');
    const originals = await unzip(Buffer.from(await res.arrayBuffer()));
    expect(originals.map((e) => e.body.toString())).toEqual(["as-sent", "framed-on-phone"]);
    expect(originals.map((e) => e.name)).toEqual(framed.map((e) => e.name));
  });

  it("falls back to the framed file when the original went missing", async () => {
    const { createEvent } = await import("@/lib/events");
    const { insertPhoto, listForArchive } = await import("@/lib/photos");
    const { writePhotoFiles, unframedKey } = await import("@/lib/storage/files");
    const { storage } = await import("@/lib/storage");
    const { newId } = await import("@/lib/security/ids");
    const { archiveResponse } = await import("@/lib/archive");

    const event = createEvent({ name: "Lost" });
    const id = newId();
    await writePhotoFiles(event.id, id, { original: Buffer.from("framed"), display: Buffer.from("d"), thumb: Buffer.from("t") }, Buffer.from("as-sent"));
    insertPhoto({ id, eventId: event.id, guestId: "g", guestName: null, width: 1, height: 1, bytes: 6, status: "visible", unframed: true });
    await storage().delete(unframedKey(event.id, id));

    const entries = await unzip(Buffer.from(await archiveResponse(event, listForArchive(event.id, "visible"), undefined, { originals: true }).arrayBuffer()));
    expect(entries.map((e) => e.body.toString())).toEqual(["framed"]);
  });

  it("deletes the original with the photo's other files", async () => {
    const { createEvent } = await import("@/lib/events");
    const { writePhotoFiles, deletePhotoFiles, unframedKey } = await import("@/lib/storage/files");
    const { storage } = await import("@/lib/storage");
    const { newId } = await import("@/lib/security/ids");

    const event = createEvent({ name: "Gone" });
    const id = newId();
    await writePhotoFiles(event.id, id, { original: Buffer.from("framed"), display: Buffer.from("d"), thumb: Buffer.from("t") }, Buffer.from("as-sent"));
    expect((await storage().read(unframedKey(event.id, id)))?.toString()).toBe("as-sent");
    await deletePhotoFiles(event.id, id);
    expect(await storage().read(unframedKey(event.id, id))).toBeNull();
  });
});

describe("a file that fails to open", () => {
  /** Makes storage().open() fail like S3 answering 503 for the keys holding `id`. */
  async function failOpen(id: string) {
    const { storage } = await import("@/lib/storage");
    const driver = storage();
    const open = driver.open.bind(driver);
    return vi.spyOn(driver, "open").mockImplementation((key, range) => (key.includes(id) ? Promise.reject(new Error("S3 answered 503")) : open(key, range)));
  }

  async function album(count: number) {
    const { createEvent } = await import("@/lib/events");
    const { insertPhoto, listForArchive } = await import("@/lib/photos");
    const { writePhotoFiles } = await import("@/lib/storage/files");
    const { newId } = await import("@/lib/security/ids");
    const event = createEvent({ name: "Broken" });
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const id = newId();
      await writePhotoFiles(event.id, id, { original: Buffer.from(`jpeg-${id}`), display: Buffer.from("d"), thumb: Buffer.from("t") });
      insertPhoto({ id, eventId: event.id, guestId: "g", guestName: null, width: 1, height: 1, bytes: 1, status: "visible" });
      ids.push(id);
      await new Promise((r) => setTimeout(r, 3));
    }
    return { event, ids, rows: listForArchive(event.id, "visible") };
  }

  it("fails the album download instead of finishing it without the photo", async () => {
    const { archiveResponse } = await import("@/lib/archive");
    const { event, ids, rows } = await album(3);
    await failOpen(ids[1]);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(archiveResponse(event, rows).arrayBuffer()).rejects.toThrow();
    expect(error).toHaveBeenCalledWith("[archive]", expect.objectContaining({ message: "S3 answered 503" }));
    error.mockRestore();
  });

  it("still skips a photo whose file is gone", async () => {
    const { storage } = await import("@/lib/storage");
    const { archiveResponse } = await import("@/lib/archive");
    const { event, ids, rows } = await album(3);
    const driver = storage();
    const open = driver.open.bind(driver);
    vi.spyOn(driver, "open").mockImplementation((key, range) => (key.includes(ids[1]) ? Promise.resolve(null) : open(key, range)));
    const entries = await unzip(Buffer.from(await archiveResponse(event, rows).arrayBuffer()));
    expect(entries.map((e) => e.name)).toEqual([expect.stringContaining(ids[0].slice(0, 8)), expect.stringContaining(ids[2].slice(0, 8))]);
  });

  it("fails the guestbook download instead of finishing it without the voice note", async () => {
    const { createEvent } = await import("@/lib/events");
    const m = await import("@/lib/messages");
    const { storage } = await import("@/lib/storage");
    const { guestbookArchiveResponse } = await import("@/lib/archive");
    const event = createEvent({ name: "Book" });
    const note = m.insertMessage({ id: crypto.randomUUID(), eventId: event.id, guestId: "b", guestName: "Tom", text: "", audioExt: "ogg", audioBytes: 3, audioSeconds: 1, status: "visible" });
    await storage().put(m.audioKey(note), Buffer.from("ogg"), "audio/ogg");
    await failOpen(note.id);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(guestbookArchiveResponse(event, [note]).arrayBuffer()).rejects.toThrow();
    expect(error).toHaveBeenCalledWith("[archive]", expect.objectContaining({ message: "S3 answered 503" }));
    error.mockRestore();
  });
});

describe("guestbookArchiveResponse", () => {
  it("holds the text deflated and each voice note stored, byte for byte", async () => {
    const { createEvent } = await import("@/lib/events");
    const m = await import("@/lib/messages");
    const { storage } = await import("@/lib/storage");
    const { guestbookArchiveResponse } = await import("@/lib/archive");

    const event = createEvent({ name: "Book" });
    const voice = crypto.randomBytes(40_000);
    const first = m.insertMessage({ id: crypto.randomUUID(), eventId: event.id, guestId: "a", guestName: "Léa", text: "Félicitations !", audioExt: null, audioBytes: null, audioSeconds: null, status: "visible" });
    await new Promise((r) => setTimeout(r, 3));
    const second = m.insertMessage({ id: crypto.randomUUID(), eventId: event.id, guestId: "b", guestName: "Tom", text: "", audioExt: "ogg", audioBytes: voice.length, audioSeconds: 2, status: "visible" });
    await storage().put(m.audioKey(second), voice, "audio/ogg");

    const res = guestbookArchiveResponse(event, [first, second]);
    expect(res.headers.get("content-disposition")).toContain('filename="book-guestbook.zip"');
    const entries = await unzip(Buffer.from(await res.arrayBuffer()));
    expect(entries.map((e) => e.name)).toEqual(["guestbook.txt", "002-tom.ogg"]);
    const [text, audio] = entries;
    expect(text.method).toBe(8);
    expect(text.size).toBe(text.body.length);
    expect(text.body.toString("utf8")).toContain("#1  Léa");
    expect(text.body.toString("utf8")).toContain("Félicitations !");
    expect(text.body.toString("utf8")).toContain("[voice note: 002-tom.ogg]");
    expect(audio.method).toBe(0);
    expect(audio.size).toBe(voice.length);
    expect(audio.body.equals(voice)).toBe(true);
  });
});

/** Open file descriptors of this process (Linux), or null where /proc doesn't exist. */
const openFds = () => (fs.existsSync("/proc/self/fd") ? fs.readdirSync("/proc/self/fd").length : null);

/** Polls until `check` holds, for up to two seconds. */
async function eventually(check: () => boolean): Promise<boolean> {
  for (let i = 0; i < 100; i++) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return check();
}

describe("a cancelled ZIP download", () => {
  it("closes the photo it was reading and stops, without an error", async () => {
    const { createEvent } = await import("@/lib/events");
    const { insertPhoto, listForArchive } = await import("@/lib/photos");
    const { writePhotoFiles } = await import("@/lib/storage/files");
    const { newId } = await import("@/lib/security/ids");
    const { archiveResponse } = await import("@/lib/archive");
    const event = createEvent({ name: "Cancelled" });
    for (let i = 0; i < 4; i++) {
      const id = newId();
      await writePhotoFiles(event.id, id, { original: crypto.randomBytes(2_000_000), display: Buffer.from("d"), thumb: Buffer.from("t") });
      insertPhoto({ id, eventId: event.id, guestId: "g", guestName: null, width: 1, height: 1, bytes: 2_000_000, status: "visible" });
    }
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const before = openFds();

    for (let round = 0; round < 5; round++) {
      const reader = archiveResponse(event, listForArchive(event.id, "visible")).body!.getReader();
      expect((await reader.read()).done).toBe(false);
      await reader.cancel();
    }

    if (before !== null) expect(await eventually(() => openFds()! <= before)).toBe(true);
    expect(error).not.toHaveBeenCalled();
    // And the next, complete, download is whole.
    const entries = await unzip(Buffer.from(await archiveResponse(event, listForArchive(event.id, "visible")).arrayBuffer()));
    expect(entries.map((e) => e.size)).toEqual([2_000_000, 2_000_000, 2_000_000, 2_000_000]);
    error.mockRestore();
  });
});

describe("appendStream", () => {
  it("completes with names archiver rewrites, instead of waiting for them forever", async () => {
    const { ZipArchive } = await import("archiver");
    const { appendStream, finalizeArchive } = await import("@/lib/archive");
    const zip = new ZipArchive({ store: true });
    const chunks: Buffer[] = [];
    zip.on("data", (chunk: Buffer) => chunks.push(chunk));
    const names = ["a//b.txt", "back\\slash.txt", "/lead.txt", "../up.txt", "c:drive.txt", "plain.txt"];
    const build = (async () => {
      for (const name of names) await appendStream(zip, Readable.from([Buffer.from(`body of ${name}`)]), { name });
      await finalizeArchive(zip);
    })();
    // A hang fails the test here rather than at the suite's timeout.
    const outcome = await Promise.race([build.then(() => "done"), new Promise((r) => setTimeout(() => r("stuck"), 2_000))]);
    expect(outcome).toBe("done");
    const entries = await unzip(Buffer.concat(chunks));
    expect(entries.map((e) => e.name)).toEqual(["a/b.txt", "back/slash.txt", "lead.txt", "up.txt", "drive.txt", "plain.txt"]);
    expect(entries.map((e) => e.body.toString())).toEqual(names.map((name) => `body of ${name}`));
  });
});
