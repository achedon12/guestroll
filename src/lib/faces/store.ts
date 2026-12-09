import "server-only";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "@/lib/config";
import { bufferToPrint, printToBuffer } from "./geometry";

/**
 * Face prints live in their own database, `faces.db` next to `guestroll.db`,
 * never in it: backups copy guestroll.db and the stored files, exports and
 * the API read guestroll.db, so none of them can carry a print, now or after
 * a change elsewhere. Losing this file loses nothing that can't be computed
 * again from the photos; a restore deletes it.
 *
 * `secure_delete` overwrites deleted rows with zeros, and the rollback journal
 * (not WAL) is deleted after each write: a deleted print doesn't linger in the
 * file. The file is created only once an event turns the search on.
 */

export const facesDbFile = () => path.join(/*turbopackIgnore: true*/ config.dataDir, "faces.db");

const globalForFaces = globalThis as unknown as { guestrollFacesDb?: Database.Database };

const SCHEMA = `
create table if not exists face_events (
  event_id text primary key,
  -- When the hosts turned the search on: photos sent from then on are indexed on their own.
  enabled_at integer not null,
  -- The hosts asked for the photos sent before as well.
  backfill integer not null default 0
);
create table if not exists face_photos (
  photo_id text primary key,
  event_id text not null,
  faces integer not null,
  indexed_at integer not null
);
create index if not exists face_photos_event on face_photos (event_id);
create table if not exists face_prints (
  photo_id text not null,
  event_id text not null,
  print blob not null
);
create index if not exists face_prints_event on face_prints (event_id);
create index if not exists face_prints_photo on face_prints (photo_id);
`;

/** The database, opened (and created when `create`); undefined when it doesn't exist and isn't wanted. */
export function facesDb(create = false): Database.Database | undefined {
  const open = globalForFaces.guestrollFacesDb;
  if (open?.open) return open;
  const file = facesDbFile();
  if (!create && !fs.existsSync(file)) return undefined;
  fs.mkdirSync(config.dataDir, { recursive: true });
  const db = new Database(file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {}
  db.pragma("journal_mode = DELETE");
  db.pragma("secure_delete = ON");
  db.pragma("busy_timeout = 5000");
  db.exec(SCHEMA);
  globalForFaces.guestrollFacesDb = db;
  return db;
}

/** Closes and deletes the database: no event uses it any more, or a restore replaced the photos it described. */
export function dropFacesDb(): void {
  globalForFaces.guestrollFacesDb?.close();
  globalForFaces.guestrollFacesDb = undefined;
  for (const suffix of ["", "-journal", "-wal", "-shm"]) fs.rmSync(facesDbFile() + suffix, { force: true });
}

export interface FaceEventRow {
  eventId: string;
  enabledAt: number;
  backfill: boolean;
}

export function getFaceEvent(eventId: string): FaceEventRow | undefined {
  const row = facesDb()?.prepare("select event_id, enabled_at, backfill from face_events where event_id = ?").get(eventId) as
    | { event_id: string; enabled_at: number; backfill: number }
    | undefined;
  return row ? { eventId: row.event_id, enabledAt: row.enabled_at, backfill: row.backfill === 1 } : undefined;
}

/** Registers an event the hosts turned the search on for; keeps its start when it already is. */
export function ensureFaceEvent(eventId: string, now = Date.now()): FaceEventRow {
  // Photos carry whole seconds (`unixepoch() * 1000`): one sent in the same second counts as after.
  facesDb(true)!.prepare("insert into face_events (event_id, enabled_at, backfill) values (?, ?, 0) on conflict (event_id) do nothing").run(eventId, Math.floor(now / 1000) * 1000);
  return getFaceEvent(eventId)!;
}

export function requestBackfill(eventId: string, now = Date.now()): void {
  ensureFaceEvent(eventId, now);
  facesDb()!.prepare("update face_events set backfill = 1 where event_id = ?").run(eventId);
}

/** The photos of the event already looked at (with or without faces). */
export function indexedPhotoIds(eventId: string): Set<string> {
  const rows = (facesDb()?.prepare("select photo_id from face_photos where event_id = ?").all(eventId) ?? []) as { photo_id: string }[];
  return new Set(rows.map((r) => r.photo_id));
}

/** Records a photo's prints, replacing any it had. */
export function savePhotoPrints(eventId: string, photoId: string, prints: Float32Array[], now = Date.now()): void {
  const db = facesDb(true)!;
  db.transaction(() => {
    db.prepare("delete from face_prints where photo_id = ?").run(photoId);
    db.prepare("insert or replace into face_photos (photo_id, event_id, faces, indexed_at) values (?, ?, ?, ?)").run(photoId, eventId, prints.length, now);
    const insert = db.prepare("insert into face_prints (photo_id, event_id, print) values (?, ?, ?)");
    for (const print of prints) insert.run(photoId, eventId, printToBuffer(print));
  })();
}

export function eventPrints(eventId: string): { photoId: string; print: Float32Array }[] {
  const rows = (facesDb()?.prepare("select photo_id, print from face_prints where event_id = ?").all(eventId) ?? []) as { photo_id: string; print: Buffer }[];
  return rows.map((r) => ({ photoId: r.photo_id, print: bufferToPrint(r.print) }));
}

/**
 * Forgets photos of one event (deleted, hidden, back to pending): their prints
 * and the fact they were looked at. Ids often come from a request: matched on
 * the event too, so an id of another event's photo removes nothing.
 */
export function forgetPhotos(eventId: string, photoIds: readonly string[]): number {
  const db = facesDb();
  if (!db || photoIds.length === 0) return 0;
  let removed = 0;
  db.transaction(() => {
    const prints = db.prepare("delete from face_prints where event_id = ? and photo_id = ?");
    const photos = db.prepare("delete from face_photos where event_id = ? and photo_id = ?");
    for (const id of photoIds) {
      prints.run(eventId, id);
      removed += photos.run(eventId, id).changes;
    }
  })();
  return removed;
}

/**
 * Forgets an event's prints, and its registration unless `keepRegistration`:
 * an event still turned on whose album went private keeps when the search
 * started (a date, nothing about anyone), so sharing it again covers the same photos.
 */
export function forgetEvent(eventId: string, keepRegistration = false): void {
  const db = facesDb();
  if (!db) return;
  db.transaction(() => {
    db.prepare("delete from face_prints where event_id = ?").run(eventId);
    db.prepare("delete from face_photos where event_id = ?").run(eventId);
    if (!keepRegistration) db.prepare("delete from face_events where event_id = ?").run(eventId);
  })();
}

/** Whether any print is stored at all. */
export function anyPrint(): boolean {
  return Boolean(facesDb()?.prepare("select 1 from face_photos limit 1").get());
}

/** Every event the database holds something for. */
export function storedEventIds(): string[] {
  const rows = (facesDb()?.prepare("select event_id from face_events union select event_id from face_photos").all() ?? []) as { event_id: string }[];
  return rows.map((r) => r.event_id);
}

export function faceCounts(eventId: string): { photos: number; faces: number } {
  const row = facesDb()?.prepare("select count(*) as photos, coalesce(sum(faces), 0) as faces from face_photos where event_id = ?").get(eventId) as
    | { photos: number; faces: number }
    | undefined;
  return row ?? { photos: 0, faces: 0 };
}
