import fs from "node:fs";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
afterEach(() => env?.cleanup());

const SHAPES: [number, number][] = [
  [1600, 1200],
  [1200, 1600],
  [1200, 1600],
  [1600, 900],
  [1200, 1200],
  [1600, 1200],
  [900, 1600],
];

/** An event of the given size, photos of every shape, a few hidden, a video, two messages and a programme. */
async function album(count: number, extra: Record<string, string> = {}) {
  env = await freshEnv({ TZ: "UTC", ...extra });
  const events = await import("@/lib/events");
  const photos = await import("@/lib/photos");
  const messages = await import("@/lib/messages");
  const { processPhoto } = await import("@/lib/images/process");
  const { writePhotoFiles } = await import("@/lib/storage/files");
  const { saveMoments } = await import("@/lib/eventMoments");
  const { parseMoments } = await import("@/lib/moments");
  const { getDb } = await import("@/lib/db/client");
  const schema = await import("@/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  const event = events.updateEvent(events.createEvent({ name: "Julie & Thomas" }).id, { eventDate: "2026-06-20", accentColor: "#1f6f5c" })!;
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const [width, height] = SHAPES[i % SHAPES.length];
    const p = await processPhoto(await sharp({ create: { width, height, channels: 3, background: { r: (i * 37) % 255, g: 120, b: (i * 91) % 255 } } }).jpeg().toBuffer());
    const id = crypto.randomUUID();
    await writePhotoFiles(event.id, id, p.files);
    const status = i % 9 === 8 ? "hidden" : "visible";
    photos.insertPhoto({ id, eventId: event.id, guestId: "g", guestName: i % 2 ? "Camille" : "Léo", width: p.width, height: p.height, bytes: 1, status, caption: i === 0 ? "Le premier baiser 💍" : null, captionStatus: i === 0 ? "visible" : null });
    // Half the day at the ceremony, the rest at dinner, a few outside.
    const createdAt = Date.parse("2026-06-20T15:10:00Z") + i * (i < count / 2 ? 60_000 : 0) + (i >= count / 2 ? 5 * 3_600_000 + i * 60_000 : 0);
    getDb().update(schema.photos).set({ createdAt }).where(eq(schema.photos.id, id)).run();
    ids.push(id);
  }
  photos.insertPhoto({ id: crypto.randomUUID(), eventId: event.id, guestId: "g", guestName: null, width: 1600, height: 900, bytes: 1, status: "visible", mediaType: "video/mp4", durationMs: 3000 });
  photos.setFavorite([ids[3]], event.id, true);
  for (const text of ["Merci pour cette journée magnifique, on s'en souviendra longtemps !", "Vive les mariés"]) {
    messages.insertMessage({ id: crypto.randomUUID(), eventId: event.id, guestId: "g", guestName: "Mamie", text, audioExt: null, audioBytes: null, audioSeconds: null, status: "visible" });
  }
  const parsed = parseMoments([
    { id: "ceremony", label: "Cérémonie", start: "2026-06-20T15:00", end: "2026-06-20T17:00" },
    { id: "dinner00", label: "Dîner", start: "2026-06-20T20:00" },
  ]);
  if (!parsed.ok) throw new Error(parsed.error);
  const saved = saveMoments(event, parsed.value, "UTC");
  return { event: saved, ids };
}

async function generate(event: { id: string } & Record<string, unknown>, options: Record<string, unknown>) {
  const book = await import("@/lib/book");
  const { parseBookOptions } = await import("@/lib/book/options");
  const { getEventById } = await import("@/lib/events");
  const parsed = parseBookOptions(options, "fr");
  if (!parsed.ok) throw new Error(parsed.error);
  const row = book.startBook(getEventById(event.id)!, parsed.value);
  await book.runBooks();
  return book.getBook(event.id, row.id)!;
}

const pages = (pdf: string) => pdf.match(/\/Type \/Page\b/g)?.length ?? 0;
/** The pixel size of every image in the file. */
const images = (pdf: string) => [...pdf.matchAll(/\/Subtype \/Image[^>]*?\/Width (\d+)[^>]*?\/Height (\d+)/gs)].map((m) => [Number(m[1]), Number(m[2])]);

describe("photo book", () => {
  it("writes a valid PDF: a cover, a section per moment, the photos, the guestbook", async () => {
    const { event } = await album(18);
    const done = await generate(event, { captions: true, guestbook: true, format: "a5-portrait", bleed: true });
    expect(done.status).toBe("done");
    // 18 photos, 2 hidden, the video left out.
    expect(done.total).toBe(16);
    expect(done.done).toBe(16);

    const { storage } = await import("@/lib/storage");
    const { bookKey } = await import("@/lib/storage/files");
    const file = (await storage().read(bookKey(event.id, done.id)))!;
    const pdf = file.toString("latin1");
    expect(pdf.startsWith("%PDF-")).toBe(true);
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
    expect(done.bytes).toBe(file.length);
    expect(pages(pdf)).toBe(done.pages);
    // Cover + two moment dividers + "other moments" + photo pages + one guestbook page.
    expect(done.pages!).toBeGreaterThanOrEqual(1 + 3 + 4 + 1);
    // Bleed: every page says where to cut. A5 is 419.53 × 595.28 pt, plus 3 mm a side.
    expect(pdf.match(/\/TrimBox/g)?.length).toBe(done.pages);
    expect(pdf).toMatch(/\/MediaBox \[0 0 436\.5\d* 612\.2\d*\]/);
    // The typeface goes in the file: a print shop has nothing to substitute.
    expect(pdf).toMatch(/\/FontFile[23]?/);
    // At most ~300 dpi at the printed size: an A5 page holds no photo wider than ~1750 px.
    const sizes = images(pdf);
    expect(sizes.length).toBe(16 + 1);
    for (const [w, h] of sizes) expect(Math.max(w, h)).toBeLessThanOrEqual(1760);
    // Nothing left behind in the data folder.
    expect(fs.readdirSync(env!.dir).filter((f) => f.startsWith(".photobook-"))).toEqual([]);
  });

  it("keeps to the selection: favorites, one moment, a cover picked by the hosts", async () => {
    const { event, ids } = await album(10);
    const favorites = await generate(event, { scope: "favorites", coverPhotoId: ids[0] });
    expect(favorites.total).toBe(1);
    // Cover + the favorite's moment divider + its page; the cover photo comes from outside the selection.
    const { storage } = await import("@/lib/storage");
    const { bookKey } = await import("@/lib/storage/files");
    const pdf = (await storage().read(bookKey(event.id, favorites.id)))!.toString("latin1");
    expect(pages(pdf)).toBe(3);
    expect(images(pdf).length).toBe(2);

    const dinner = await generate(event, { moments: ["dinner00"] });
    // Photos 5 to 9 were sent at dinner; the 9th is hidden.
    expect(dinner.total).toBe(4);

    const book = await import("@/lib/book");
    const { parseBookOptions } = await import("@/lib/book/options");
    const { getEventById } = await import("@/lib/events");
    const souvenir = parseBookOptions({ scope: "souvenir" }, "en");
    // An empty selection is refused at once.
    expect(() => book.startBook(getEventById(event.id)!, (souvenir as { ok: true; value: never }).value)).toThrow(book.EmptyBook);

    await book.deleteBook(dinner);
    expect(book.getBook(event.id, dinner.id)).toBeUndefined();
    expect(await storage().read(bookKey(event.id, dinner.id))).toBeNull();
  });

  it("stops a book deleted while it is written, and leaves no file", async () => {
    const { event } = await album(12);
    const book = await import("@/lib/book");
    const { parseBookOptions } = await import("@/lib/book/options");
    const { getEventById } = await import("@/lib/events");
    const row = book.startBook(getEventById(event.id)!, (parseBookOptions({}, "en") as { ok: true; value: never }).value);
    const run = book.runBooks();
    await book.deleteBook(row);
    await run;
    expect(book.listBooks(event.id)).toEqual([]);
    expect(fs.readdirSync(env!.dir).filter((f) => f.startsWith(".photobook-"))).toEqual([]);
    const { storage } = await import("@/lib/storage");
    const keys: string[] = [];
    for await (const item of storage().list(event.id)) keys.push(item.key);
    expect(keys.filter((k) => k.includes("/books/"))).toEqual([]);
  });

  it("is left out of backups", async () => {
    const { event } = await album(3);
    const done = await generate(event, {});
    expect(done.status).toBe("done");
    const { writeBackupFile } = await import("@/lib/backup");
    const { file } = await writeBackupFile();
    const zip = fs.readFileSync(file).toString("latin1");
    expect(zip).toContain(`uploads/${event.id}/`);
    expect(zip).not.toContain("/books/");
    fs.rmSync(file);
  });
});

const endpoint = process.env.S3_TEST_ENDPOINT;
describe.runIf(endpoint)("photo book on S3", () => {
  it("reads the photos from the bucket and stores the book there", async () => {
    const bucket = process.env.S3_TEST_BUCKET ?? "guestroll-test";
    const keys = { accessKeyId: process.env.S3_TEST_ACCESS_KEY ?? "minioadmin", secretAccessKey: process.env.S3_TEST_SECRET_KEY ?? "minioadmin" };
    const { AwsClient } = await import("aws4fetch");
    await new AwsClient({ ...keys, region: "us-east-1", service: "s3" }).fetch(`${endpoint}/${bucket}`, { method: "PUT" });
    const { event } = await album(5, { STORAGE_DRIVER: "s3", S3_ENDPOINT: endpoint!, S3_BUCKET: bucket, S3_ACCESS_KEY_ID: keys.accessKeyId, S3_SECRET_ACCESS_KEY: keys.secretAccessKey, S3_PREFIX: `book-${Date.now()}` });
    const done = await generate(event, { format: "square-21" });
    expect(done.status).toBe("done");
    const { storage } = await import("@/lib/storage");
    const { bookKey } = await import("@/lib/storage/files");
    expect(storage().name).toBe("s3");
    const opened = (await storage().open(bookKey(event.id, done.id)))!;
    expect(opened.size).toBe(done.bytes);
    opened.stream.destroy();
    await storage().deletePrefix("");
  });
});
