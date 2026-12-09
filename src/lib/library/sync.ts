import "server-only";
import type { Readable } from "node:stream";
import { and, asc, count, desc, eq, inArray, isNotNull, lte, max, ne, sql } from "drizzle-orm";
import { eventFolder } from "@/lib/cloud/export";
import { parseFolder } from "@/lib/cloud/settings";
import { ensureFolders, putFile } from "@/lib/cloud/webdav";
import { config } from "@/lib/config";
import { getDb } from "@/lib/db/client";
import { librarySyncItems, librarySyncTargets, photos, type EventRow, type LibrarySyncItemRow, type LibrarySyncTargetRow, type PhotoRow } from "@/lib/db/schema";
import { getEventById } from "@/lib/events";
import { librarySyncFailedMail } from "@/lib/mail/templates";
import { slugify } from "@/lib/security/ids";
import { enqueueMail } from "@/lib/mail/outbox";
import { instanceRecipients } from "@/lib/mail/settings";
import { getPhoto } from "@/lib/photos";
import { fileExt, fileMime, openPhotoStream } from "@/lib/storage/files";
import { backgroundBaseUrl } from "@/lib/urls";
import { notify } from "@/lib/webhooks/queue";
import { addToAlbum, findOrCreateAlbum, serverVersion, uploadAsset } from "./immich";
import { getImmichSettings, getWebdavSettings, isConfigured, type ImmichSettings, type WebdavSettings } from "./settings";
import { LIBRARY_DESTINATIONS, type LibraryDestination, type LibraryTargetDto } from "./types";

/**
 * Library sync: copies an event's published photos into the hosts' own photo
 * library (an Immich album, a Nextcloud folder), as they come or on demand.
 *
 * Every photo bound for a destination gets a row in `library_sync_items`, and
 * a photo with a `sent` row is never sent there again: that table, not memory,
 * is what makes it idempotent across restarts. The one gap (a crash after the
 * upload, before the row says `sent`) is closed by the destinations
 * themselves: Immich answers `duplicate` for a file it already has, and a
 * WebDAV PUT to the same path replaces the file.
 *
 * Nothing is ever deleted on the other side: a photo hidden or deleted here
 * after it was sent stays in the library. One not sent yet is dropped from the
 * queue, and queued again if it's published again.
 */

/** Waits after the 1st, 2nd… failure; the 6th failure in a row is final (a little over 7 hours in all). */
export const BACKOFF_MS = [60_000, 300_000, 900_000, 3_600_000, 21_600_000];
export const MAX_ATTEMPTS = BACKOFF_MS.length + 1;

export const nextAttemptDelay = (attempts: number): number => BACKOFF_MS[Math.min(attempts, BACKOFF_MS.length) - 1] ?? BACKOFF_MS[0];

// ---- Per-event settings ----

const defaults = (event: Pick<EventRow, "name" | "eventDate">, destination: LibraryDestination) => ({
  enabled: false,
  auto: true,
  scope: "visible" as const,
  videos: true,
  album: destination === "immich" ? event.name.slice(0, 100) : eventFolder(event),
});

export function getTarget(eventId: string, destination: LibraryDestination): LibrarySyncTargetRow | undefined {
  return getDb()
    .select()
    .from(librarySyncTargets)
    .where(and(eq(librarySyncTargets.eventId, eventId), eq(librarySyncTargets.destination, destination)))
    .get();
}

export interface TargetInput {
  enabled: boolean;
  auto: boolean;
  scope: "visible" | "favorites";
  videos: boolean;
  album: string;
}

/** The event form's values for one destination, checked. */
export function parseTargetBody(destination: LibraryDestination, input: unknown): { errors: Record<string, string> } | { value: TargetInput } {
  const body = (input ?? {}) as Record<string, unknown>;
  let album: string | null;
  if (destination === "immich") {
    const name = typeof body.album === "string" ? body.album.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim() : "";
    album = name.length > 100 ? null : name;
  } else {
    album = parseFolder(body.album ?? "");
  }
  if (album === null) return { errors: { album: "invalid" } };
  return {
    value: {
      enabled: body.enabled === true,
      auto: body.auto !== false,
      scope: body.scope === "favorites" ? "favorites" : "visible",
      videos: body.videos !== false,
      album,
    },
  };
}

/**
 * Saves one event's sync to one destination. A new album or folder starts that
 * event over there (Immich recognizes the photos it already has); turning it
 * off drops what was still waiting, never what was sent.
 */
export function saveTarget(eventId: string, destination: LibraryDestination, input: TargetInput, now = Date.now()): void {
  const db = getDb();
  db.transaction((tx) => {
    const previous = tx
      .select()
      .from(librarySyncTargets)
      .where(and(eq(librarySyncTargets.eventId, eventId), eq(librarySyncTargets.destination, destination)))
      .get();
    const moved = previous !== undefined && previous.album !== input.album;
    tx.insert(librarySyncTargets)
      .values({ eventId, destination, ...input, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [librarySyncTargets.eventId, librarySyncTargets.destination],
        set: { ...input, updatedAt: now, ...(moved ? { remoteAlbumId: null } : {}) },
      })
      .run();
    const forEvent = and(eq(librarySyncItems.eventId, eventId), eq(librarySyncItems.destination, destination));
    if (moved) tx.delete(librarySyncItems).where(forEvent).run();
    else if (!input.enabled) tx.delete(librarySyncItems).where(and(forEvent, ne(librarySyncItems.status, "sent"))).run();
  });
}

/**
 * The destination's server changed (or was disconnected): what was sent to the
 * old one says nothing about the new one. Its records go, and Immich album ids with them.
 */
export function forgetDestination(destination: LibraryDestination): void {
  getDb().delete(librarySyncItems).where(eq(librarySyncItems.destination, destination)).run();
  getDb().update(librarySyncTargets).set({ remoteAlbumId: null }).where(eq(librarySyncTargets.destination, destination)).run();
}

/** Both destinations for the event page: its settings (or the defaults) and where it stands. */
export function listTargets(event: Pick<EventRow, "id" | "name" | "eventDate">): LibraryTargetDto[] {
  const rows = getDb().select().from(librarySyncTargets).where(eq(librarySyncTargets.eventId, event.id)).all();
  const counts = getDb()
    .select({ destination: librarySyncItems.destination, status: librarySyncItems.status, n: count(), lastSentAt: max(librarySyncItems.sentAt) })
    .from(librarySyncItems)
    .where(eq(librarySyncItems.eventId, event.id))
    .groupBy(librarySyncItems.destination, librarySyncItems.status)
    .all();
  return LIBRARY_DESTINATIONS.map((destination) => {
    const row = rows.find((r) => r.destination === destination);
    const n = (status: LibrarySyncItemRow["status"]) => counts.find((c) => c.destination === destination && c.status === status)?.n ?? 0;
    const lastError = getDb()
      .select({ error: librarySyncItems.lastError })
      .from(librarySyncItems)
      .where(and(eq(librarySyncItems.eventId, event.id), eq(librarySyncItems.destination, destination), ne(librarySyncItems.status, "sent"), isNotNull(librarySyncItems.lastError)))
      .orderBy(desc(librarySyncItems.updatedAt))
      .limit(1)
      .get()?.error;
    const settings = row ? { enabled: row.enabled, auto: row.auto, scope: row.scope, videos: row.videos, album: row.album } : defaults(event, destination);
    return {
      destination,
      configured: isConfigured(destination),
      ...settings,
      sent: n("sent"),
      pending: n("pending"),
      failed: n("failed"),
      lastError: lastError ?? null,
      lastSentAt: counts.find((c) => c.destination === destination && c.status === "sent")?.lastSentAt ?? null,
    };
  });
}

// ---- The queue ----

/** Queues the event's photos the target takes that aren't tracked yet. Returns how many. */
export function enqueueEvent(target: Pick<LibrarySyncTargetRow, "eventId" | "destination" | "scope" | "videos">, now = Date.now()): number {
  const result = getDb().run(sql`
    INSERT INTO ${librarySyncItems} (destination, photo_id, event_id, status, attempts, next_attempt_at, created_at, updated_at)
    SELECT ${target.destination}, ${photos.id}, ${photos.eventId}, 'pending', 0, ${now}, ${now}, ${now}
    FROM ${photos}
    WHERE ${photos.eventId} = ${target.eventId}
      AND ${photos.status} = 'visible'
      ${target.scope === "favorites" ? sql`AND ${photos.favorite} = 1` : sql``}
      ${target.videos ? sql`` : sql`AND ${photos.mediaType} IS NULL`}
    ORDER BY ${photos.createdAt}
    ON CONFLICT DO NOTHING`);
  return result.changes;
}

/** What the automatic sync picks up on each scheduler tick: newly published photos of every target on automatic. */
export function enqueueAutomatic(now = Date.now()): number {
  const targets = getDb()
    .select()
    .from(librarySyncTargets)
    .where(and(eq(librarySyncTargets.enabled, true), eq(librarySyncTargets.auto, true)))
    .all();
  let queued = 0;
  for (const target of targets) if (isConfigured(target.destination)) queued += enqueueEvent(target, now);
  return queued;
}

/**
 * "Send now": queues every photo the target takes, and gives the failed and
 * waiting ones a fresh start. Sent ones stay sent.
 */
export function sendNow(eventId: string, destination: LibraryDestination, now = Date.now()): number {
  const target = getTarget(eventId, destination);
  if (!target?.enabled) return 0;
  const queued = enqueueEvent(target, now);
  getDb()
    .update(librarySyncItems)
    .set({ status: "pending", attempts: 0, nextAttemptAt: now, updatedAt: now })
    .where(and(eq(librarySyncItems.eventId, eventId), eq(librarySyncItems.destination, destination), inArray(librarySyncItems.status, ["pending", "failed"])))
    .run();
  void runLibrarySync().catch((error) => console.error("[library]", (error as Error).message));
  return queued;
}

// ---- Sending ----

/** `2026-10-17_21-04-33-camille-1a2b3c4d.jpg`: stable (the same photo, the same name, so a resend replaces it), sorted by time. */
export function syncFileName(photo: Pick<PhotoRow, "id" | "guestName" | "mediaType" | "createdAt">): string {
  const at = new Date(photo.createdAt).toISOString().slice(0, 19).replace("T", "_").replace(/:/g, "-");
  return `${at}-${slugify(photo.guestName ?? "") || "guest"}-${photo.id.slice(0, 8)}.${fileExt("original", photo.mediaType)}`;
}

/** Whether the target takes this photo now: published, a favorite if it asks, a video only if it takes them. */
export function takes(target: Pick<LibrarySyncTargetRow, "enabled" | "scope" | "videos">, photo: Pick<PhotoRow, "status" | "favorite" | "mediaType">): boolean {
  return target.enabled && photo.status === "visible" && (target.scope !== "favorites" || photo.favorite) && (target.videos || !photo.mediaType);
}

interface Pass {
  /** Destinations that failed during this pass: their next photos wait for the next one. */
  broken: Set<LibraryDestination>;
  immich?: { settings: ImmichSettings; legacy: boolean };
  webdav?: { settings: WebdavSettings; folders: Set<string> };
}

async function sendToImmich(pass: Pass, target: LibrarySyncTargetRow, photo: PhotoRow, file: { stream: Readable; size: number }): Promise<string> {
  if (!pass.immich) {
    const settings = getImmichSettings()!;
    const version = await serverVersion(settings);
    pass.immich = { settings, legacy: version.major < 3 };
  }
  const { settings, legacy } = pass.immich;
  const asset = await uploadAsset(settings, file, {
    filename: syncFileName(photo),
    contentType: fileMime("original", photo.mediaType),
    takenAt: new Date(photo.createdAt),
    deviceAssetId: `guestroll-${photo.id}`,
    legacyFields: legacy,
  });
  if (target.album) {
    const album = async () => {
      const id = await findOrCreateAlbum(settings, target.album);
      getDb()
        .update(librarySyncTargets)
        .set({ remoteAlbumId: id })
        .where(and(eq(librarySyncTargets.eventId, target.eventId), eq(librarySyncTargets.destination, "immich")))
        .run();
      target.remoteAlbumId = id;
      return id;
    };
    const albumId = target.remoteAlbumId ?? (await album());
    // Deleted in Immich since: made again, once.
    if ((await addToAlbum(settings, albumId, asset.id)) === "missing" && (await addToAlbum(settings, await album(), asset.id)) === "missing") {
      throw new Error("The Immich album can't be found or created");
    }
  }
  return asset.id;
}

async function sendToWebdav(pass: Pass, target: LibrarySyncTargetRow, photo: PhotoRow, file: { stream: Readable; size: number }): Promise<string> {
  pass.webdav ??= { settings: getWebdavSettings()!, folders: new Set() };
  const { settings, folders } = pass.webdav;
  const folder = [...settings.folder.split("/"), ...target.album.split("/")].filter(Boolean);
  const key = folder.join("/");
  if (!folders.has(key)) {
    await ensureFolders({ ...settings, network: "lan" }, folder);
    folders.add(key);
  }
  const name = syncFileName(photo);
  await putFile({ ...settings, network: "lan" }, [...folder, name], file, fileMime("original", photo.mediaType));
  return [...folder, name].join("/");
}

/** Sends one queued photo. On a failure, the rest of that destination's queue waits for the next pass. */
async function processItem(pass: Pass, item: LibrarySyncItemRow, now: number): Promise<"sent" | "skipped" | "failed"> {
  const db = getDb();
  const where = and(eq(librarySyncItems.destination, item.destination), eq(librarySyncItems.photoId, item.photoId));
  const target = getTarget(item.eventId, item.destination);
  const photo = getPhoto(item.photoId);
  // Turned off, hidden, unfavorited since it was queued: it leaves the queue (and comes back if published again).
  if (!target || !photo || !takes(target, photo)) {
    db.delete(librarySyncItems).where(and(where, ne(librarySyncItems.status, "sent"))).run();
    return "skipped";
  }
  if (!isConfigured(item.destination)) {
    pass.broken.add(item.destination);
    return "skipped";
  }
  let file: Awaited<ReturnType<typeof openPhotoStream>> = null;
  try {
    file = await openPhotoStream(photo.eventId, photo.id, "original", photo.mediaType);
    if (!file) throw new Error("The original file is missing from the storage");
    const remoteId = item.destination === "immich" ? await sendToImmich(pass, target, photo, file) : await sendToWebdav(pass, target, photo, file);
    db.update(librarySyncItems).set({ status: "sent", attempts: item.attempts + 1, remoteId, lastError: null, sentAt: Date.now(), updatedAt: Date.now() }).where(where).run();
    return "sent";
  } catch (error) {
    const attempts = item.attempts + 1;
    const message = readable(error);
    const failed = attempts >= MAX_ATTEMPTS;
    db.update(librarySyncItems)
      .set({ status: failed ? "failed" : "pending", attempts, nextAttemptAt: now + nextAttemptDelay(attempts), lastError: message, updatedAt: Date.now() })
      .where(where)
      .run();
    if (failed) alertFailure(item.destination, item.eventId, message);
    pass.broken.add(item.destination);
    return "failed";
  } finally {
    // Unread (the destination failed first): closed quietly, its own late errors included.
    file?.stream.on("error", () => {}).destroy();
  }
}

/** The error as the owner reads it: short, and never a secret (none of the messages carry one). */
function readable(error: unknown): string {
  const e = error as NodeJS.ErrnoException;
  const text =
    e?.code === "ECONNREFUSED"
      ? "Connection refused: is the server running, and is the address right?"
      : e?.code === "ENOTFOUND" || e?.code === "EAI_AGAIN"
        ? "This address's name doesn't resolve"
        : e?.code === "ECONNRESET"
          ? "The server closed the connection"
          : e?.code?.startsWith("ERR_TLS") || e?.code === "DEPTH_ZERO_SELF_SIGNED_CERT" || e?.code === "SELF_SIGNED_CERT_IN_CHAIN" || e?.code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
            ? `The server's HTTPS certificate isn't trusted (${e.code})`
            : (e?.message ?? String(error));
  return text.slice(0, 300);
}

const DESTINATION_NAMES: Record<LibraryDestination, string> = { immich: "Immich", webdav: "Nextcloud / WebDAV" };

/** A photo failed for good: the owners hear it once a day per destination, by email and webhooks (like a failed backup). */
function alertFailure(destination: LibraryDestination, eventId: string, error: string) {
  const event = getEventById(eventId);
  const url = `${backgroundBaseUrl()}/admin/events/${eventId}?tab=share#library`;
  const mail = librarySyncFailedMail({ app: config.appName, locale: config.locale, url, error, destination: DESTINATION_NAMES[destination], event: event?.name ?? "" });
  const day = Math.floor(Date.now() / 86_400_000);
  for (const to of instanceRecipients()) enqueueMail({ to, mail, kind: "alert:library", eventId, dedupeKey: `library-failed:${destination}:${day}:${to}` });
  notify(
    { kind: "library_sync_failed", title: mail.subject, message: error, url, ...(event ? { event: { id: event.id, name: event.name } } : {}), data: { destination } },
    `library-failed:${destination}:${day}`,
  );
}

const globalForSync = globalThis as unknown as { guestrollLibrarySync?: Promise<number> };

/**
 * Sends what is due, one photo at a time, until nothing is. A call while a
 * pass runs returns that pass. Resolves to the number of photos sent.
 */
export function runLibrarySync(): Promise<number> {
  if (config.demo.enabled) return Promise.resolve(0);
  globalForSync.guestrollLibrarySync ??= drain().finally(() => {
    globalForSync.guestrollLibrarySync = undefined;
  });
  return globalForSync.guestrollLibrarySync;
}

async function drain(): Promise<number> {
  const pass: Pass = { broken: new Set() };
  const tried = new Set<string>();
  let sent = 0;
  for (;;) {
    const now = Date.now();
    const usable = LIBRARY_DESTINATIONS.filter((d) => !pass.broken.has(d));
    if (usable.length === 0) return sent;
    const due = getDb()
      .select()
      .from(librarySyncItems)
      .where(and(eq(librarySyncItems.status, "pending"), lte(librarySyncItems.nextAttemptAt, now), inArray(librarySyncItems.destination, usable)))
      .orderBy(asc(librarySyncItems.createdAt), asc(librarySyncItems.photoId))
      .limit(20)
      .all()
      .filter((item) => !tried.has(`${item.destination}:${item.photoId}`));
    if (due.length === 0) return sent;
    for (const item of due) {
      if (pass.broken.has(item.destination)) continue;
      // Each row once per pass: one left pending (a destination not set up) isn't tried again and again.
      tried.add(`${item.destination}:${item.photoId}`);
      if ((await processItem(pass, item, now)) === "sent") sent++;
    }
  }
}
