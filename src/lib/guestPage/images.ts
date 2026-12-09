import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { events, type EventRow } from "@/lib/db/schema";
import { processPageImage } from "@/lib/images/process";
import { PAGE_IMAGE_FORMATS, PAGE_IMAGE_WIDTHS, type PageImageFormat } from "./formats";
import { storage } from "@/lib/storage";
import { readGuestPage, type GuestPageStyle, type ImageKind, type PageImage } from "./style";

/**
 * Where a guest page picture lives, whatever the driver:
 * `<eventId>/page-<kind>.<width>.<format>`. Inside the event's folder, so it
 * goes with the event, its backups and its deletion like every other file; it
 * leaves storage only through the routes that check access (lib/policy.ts).
 */
const SAFE_ID = /^[0-9a-f-]{36}$/;

export function pageImageKey(eventId: string, kind: ImageKind, width: number, format: PageImageFormat): string {
  if (!SAFE_ID.test(eventId)) throw new Error("Invalid storage id");
  return `${eventId}/page-${kind}.${width}.${format}`;
}

const allKeys = (eventId: string, kind: ImageKind) => PAGE_IMAGE_WIDTHS.flatMap((w) => PAGE_IMAGE_FORMATS.map((f) => pageImageKey(eventId, kind, w, f)));

export const PAGE_IMAGE_MIME: Record<PageImageFormat, string> = { avif: "image/avif", webp: "image/webp" };

/** `image.1200.avif` → its parts, or null for anything else (the routes' file names). */
export function parsePageImageFile(file: string): { kind: ImageKind; width: number; format: PageImageFormat } | null {
  const match = /^(image|card)\.(\d{3,4})\.(avif|webp)$/.exec(file);
  if (!match) return null;
  const width = Number(match[2]);
  if (!(PAGE_IMAGE_WIDTHS as readonly number[]).includes(width)) return null;
  return { kind: match[1] as ImageKind, width, format: match[3] as PageImageFormat };
}

function saveStyle(eventId: string, style: GuestPageStyle): EventRow | undefined {
  return getDb().update(events).set({ guestPage: JSON.stringify(style) }).where(eq(events.id, eventId)).returning().get();
}

/** Encodes and stores a new picture, then points the event at it. Throws InvalidImageError or ImageQueueFullError. */
export async function storePageImage(event: EventRow, kind: ImageKind, input: Buffer): Promise<EventRow | undefined> {
  const processed = await processPageImage(input, { crisp: kind === "card" });
  await Promise.all(processed.files.map((f) => storage().put(pageImageKey(event.id, kind, f.width, f.format), f.data, PAGE_IMAGE_MIME[f.format])));
  const widths = [...new Set(processed.files.map((f) => f.width))].sort((a, b) => a - b);
  // A smaller picture than the last one: its wider files would be left behind.
  const kept = new Set(processed.files.map((f) => pageImageKey(event.id, kind, f.width, f.format)));
  await Promise.all(allKeys(event.id, kind).filter((key) => !kept.has(key)).map((key) => storage().delete(key)));
  const image: PageImage = { version: Date.now(), width: processed.width, height: processed.height, widths, tones: processed.tones };
  // Read again: the encoding took a moment, the hosts may have saved other settings meanwhile.
  const current = getDb().select({ guestPage: events.guestPage }).from(events).where(eq(events.id, event.id)).get();
  if (!current) return undefined;
  return saveStyle(event.id, { ...readGuestPage(current.guestPage), [kind]: image });
}

export async function deletePageImage(event: EventRow, kind: ImageKind): Promise<EventRow | undefined> {
  await Promise.all(allKeys(event.id, kind).map((key) => storage().delete(key)));
  return saveStyle(event.id, { ...readGuestPage(event.guestPage), [kind]: null });
}

export function readPageImage(eventId: string, kind: ImageKind, width: number, format: PageImageFormat): Promise<Buffer | null> {
  return storage().read(pageImageKey(eventId, kind, width, format));
}

/** A duplicated event gets its own copies: deleting either event leaves the other's pictures alone. */
export async function copyPageImages(fromId: string, toId: string, style: GuestPageStyle): Promise<void> {
  const copies: Promise<void>[] = [];
  for (const kind of ["image", "card"] as const) {
    const image = style[kind];
    if (!image) continue;
    for (const width of image.widths) {
      for (const format of PAGE_IMAGE_FORMATS) {
        copies.push(
          readPageImage(fromId, kind, width, format).then((data) => (data ? storage().put(pageImageKey(toId, kind, width, format), data, PAGE_IMAGE_MIME[format]) : undefined)),
        );
      }
    }
  }
  await Promise.all(copies);
}
