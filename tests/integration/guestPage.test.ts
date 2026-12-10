import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";
import { jpeg } from "../helpers/images";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => (env = await freshEnv({ SESSION_SECRET: "" })));
afterEach(() => env.cleanup());

async function setup() {
  const events = await import("@/lib/events");
  const images = await import("@/lib/guestPage/images");
  const serve = await import("@/lib/guestPage/serve");
  const { readGuestPage } = await import("@/lib/guestPage/style");
  const { storage } = await import("@/lib/storage");
  const event = (guestPage?: object) => {
    const row = events.createEvent({ name: "Wedding" });
    return guestPage ? events.updateEvent(row.id, { guestPage: JSON.stringify(guestPage) })! : row;
  };
  const keys = async (eventId: string) => {
    const out: string[] = [];
    for await (const item of storage().list(eventId)) out.push(item.key.slice(eventId.length + 1));
    return out.filter((k) => k.startsWith("page-")).sort();
  };
  return { events, images, serve, readGuestPage, storage, event, keys };
}

/** A photo with real shadows and highlights, and EXIF a phone would write. */
async function photo(width: number, height: number): Promise<Buffer> {
  const half = Math.floor(width / 2);
  return sharp({ create: { width, height, channels: 3, background: { r: 245, g: 240, b: 230 } } })
    .composite([{ input: { create: { width: half, height, channels: 3, background: { r: 10, g: 12, b: 20 } } }, left: 0, top: 0 }])
    .jpeg()
    .withExif({ IFD0: { Make: "TestPhone", Model: "Guestroll 1" } })
    .toBuffer();
}

const anyone = { admin: undefined };
const host = (eventId: string) => ({ admin: { all: false as const, eventIds: [eventId] } });

describe("custom guest page pictures", () => {
  it("are encoded in AVIF and WebP at the widths a page asks for, without metadata", async () => {
    const { images, event, keys, storage } = await setup();
    const e = event();
    const updated = (await images.storePageImage(e, "image", await photo(2400, 1600)))!;
    const style = (await import("@/lib/guestPage/style")).readGuestPage(updated.guestPage);
    expect(style.image).toMatchObject({ width: 2400, height: 1600, widths: [480, 828, 1200, 1920] });
    // Half black, half paper: a light theme needs a veil, and so does a dark one.
    expect(style.image!.tones.dark).toBeLessThan(30);
    expect(style.image!.tones.light).toBeGreaterThan(220);
    expect(await keys(e.id)).toEqual(["480", "828", "1200", "1920"].flatMap((w) => [`page-image.${w}.avif`, `page-image.${w}.webp`]).sort());
    const avif = (await storage().read(`${e.id}/page-image.1200.avif`))!;
    const meta = await sharp(avif).metadata();
    expect(meta.format).toBe("heif");
    expect(meta.width).toBe(1200);
    expect(meta.exif).toBeUndefined();
    const webp = await sharp((await storage().read(`${e.id}/page-image.480.webp`))!).metadata();
    expect([webp.format, webp.width, webp.exif]).toEqual(["webp", 480, undefined]);
    // Far lighter than the upload.
    expect(avif.length).toBeLessThan(60_000);
  });

  it("never stretches a small picture, and a smaller one replaces the wider files of the last", async () => {
    const { images, event, keys, readGuestPage } = await setup();
    const e = event();
    await images.storePageImage(e, "card", await photo(1300, 900));
    expect(await keys(e.id)).toHaveLength(6);
    const updated = (await images.storePageImage(e, "card", await jpeg({ width: 400, height: 600 })))!;
    expect(readGuestPage(updated.guestPage).card).toMatchObject({ width: 400, height: 600, widths: [480] });
    expect(await keys(e.id)).toEqual(["page-card.480.avif", "page-card.480.webp"]);
  });

  it("refuses what isn't an image", async () => {
    const { images, event } = await setup();
    const { InvalidImageError } = await import("@/lib/images/process");
    await expect(images.storePageImage(event(), "image", Buffer.from("<svg onload=alert(1)>"))).rejects.toBeInstanceOf(InvalidImageError);
  });

  it("keep the hosts' other settings, and a settings save never sets or clears them", async () => {
    const { images, events, event, readGuestPage } = await setup();
    const e = event({ enabled: true, headingFont: "lora" });
    await images.storePageImage(e, "image", await photo(900, 600));
    const forged = { version: 1, width: 10, height: 10, widths: [480], tones: { dark: 0, light: 0 } };
    const { parseEventInput } = await import("@/lib/validation");
    const input = parseEventInput({ guestPage: { enabled: true, headingFont: "playfair", image: null, card: forged } }, true);
    expect(input.ok).toBe(true);
    const saved = readGuestPage(events.updateEvent(e.id, input.ok ? input.value : {})!.guestPage);
    expect(saved.headingFont).toBe("playfair");
    expect(saved.image).toMatchObject({ width: 900, height: 600 });
    expect(saved.card).toBeNull();
  });

  it("go when the hosts remove them", async () => {
    const { images, event, keys, readGuestPage } = await setup();
    const e = event();
    await images.storePageImage(e, "image", await photo(900, 600));
    const after = (await images.deletePageImage(e, "image"))!;
    expect(readGuestPage(after.guestPage).image).toBeNull();
    expect(await keys(e.id)).toEqual([]);
  });

  it("are served only as the policy allows, and only the encoded files", async () => {
    const { images, serve, event, events } = await setup();
    const e = event();
    await images.storePageImage(e, "image", await photo(900, 600));
    const row = () => events.getEventById(e.id)!;

    // Off: only its hosts, previewing.
    expect((await serve.pageImageResponse(row(), "image.480.webp", anyone, "event")).status).toBe(404);
    const preview = await serve.pageImageResponse(row(), "image.480.webp", host(e.id), "event");
    expect(preview.status).toBe(200);
    expect(preview.headers.get("cache-control")).toBe("private, no-store");

    events.updateEvent(e.id, { guestPage: JSON.stringify({ enabled: true }) });
    const res = await serve.pageImageResponse(row(), "image.480.avif", anyone, "event");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/avif");
    expect(res.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect((await serve.pageImageResponse(row(), "image.480.webp", anyone, "share-open")).status).toBe(200);
    expect((await serve.pageImageResponse(row(), "image.480.webp", anyone, "share-locked")).status).toBe(404);

    // Nothing else of the event's folder, and no width it doesn't have.
    for (const file of ["image.1920.webp", "card.480.webp", "logo.png", "../x", "image.480.png", "image.481.webp"]) {
      expect((await serve.pageImageResponse(row(), file, host(e.id), "event")).status, file).toBe(404);
    }
  });

  it("are copied with a duplicated event, and each event keeps its own", async () => {
    const { images, events, event, keys, readGuestPage } = await setup();
    const e = event({ enabled: true, preset: "festive", headingFont: "pacifico", texts: { all: { title: "Anna & Tom" }, fr: { button: "Clic" } }, onWall: true });
    await images.storePageImage(e, "image", await photo(900, 600));
    await images.storePageImage(events.getEventById(e.id)!, "card", await photo(700, 1000));
    const source = events.getEventById(e.id)!;
    const copy = await events.duplicateEvent(source, "Next year");
    expect(readGuestPage(copy.guestPage)).toEqual(readGuestPage(source.guestPage));
    expect(await keys(copy.id)).toEqual(await keys(source.id));
    await events.deleteEvent(source.id);
    expect(await keys(copy.id)).toHaveLength(6);
  });

  it("go with a deleted event", async () => {
    const { images, events, event, keys } = await setup();
    const e = event();
    await images.storePageImage(e, "image", await photo(600, 400));
    await events.deleteEvent(e.id);
    expect(await keys(e.id)).toEqual([]);
  });

  it("are in backups, and a restore brings the page back as it was", async () => {
    const { images, events, event, keys, readGuestPage } = await setup();
    const e = event({ enabled: true, headingFont: "lora", texts: { all: { welcome: "Welcome!" } } });
    await images.storePageImage(e, "image", await photo(900, 600));
    const before = events.getEventById(e.id)!.guestPage;
    const { backupResponse, restoreBackup } = await import("@/lib/backup");
    const file = path.join(env.dir, "backup.zip");
    await pipeline(Readable.fromWeb((await backupResponse()).body as import("node:stream/web").ReadableStream), fs.createWriteStream(file));

    await images.deletePageImage(events.getEventById(e.id)!, "image");
    events.updateEvent(e.id, { guestPage: JSON.stringify({ enabled: false }) });
    await restoreBackup(file);

    expect(events.getEventById(e.id)!.guestPage).toBe(before);
    expect(readGuestPage(before).texts.all?.welcome).toBe("Welcome!");
    expect(await keys(e.id)).toHaveLength(4);
  });

  it("leave an event that never turned its page on exactly as it was", async () => {
    const { events, event } = await setup();
    const e = event();
    expect(e.guestPage).toBeNull();
    expect(events.toAdminEvent(e).guestPage.enabled).toBe(false);
    const copy = await events.duplicateEvent(e, "Copy");
    expect(copy.guestPage).toBeNull();
  });
});
