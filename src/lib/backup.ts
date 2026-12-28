import "server-only";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ZipArchive } from "archiver";
import yauzl from "yauzl";
import { appendStream, ArchiveCancelled, finalizeArchive } from "@/lib/archive";
import { forgetSessionSecret } from "@/lib/auth/secret";
import { config } from "@/lib/config";
import { closeDb, getDb, snapshotDb } from "@/lib/db/client";
import { dropFacesDb } from "@/lib/faces/store";
import { newId } from "@/lib/security/ids";
import { storage } from "@/lib/storage";
import { compareVersions } from "@/lib/version";
import pkg from "../../package.json";

/**
 * A backup is one ZIP: `manifest.json`, `guestroll.db` (an online snapshot,
 * consistent while uploads keep coming), `uploads/<key>` for every stored file
 * whatever the storage driver, and `session-secret` when the instance generated
 * its own (so sealed settings and the restored accounts' cookies keep working).
 * Restoring into another driver is how photos move from disk to S3.
 */

export interface Manifest {
  app: "guestroll";
  version: string;
  createdAt: string;
  storage: string;
  files: number;
  bytes: number;
}

export class BackupError extends Error {}

/**
 * A backup made by a newer release than this one. Its database may hold
 * migrations this code doesn't know, and an older release doesn't undo them:
 * running on it could lose or misread data. Update first, then restore.
 */
export class BackupTooNewError extends BackupError {
  constructor(
    readonly backupVersion: string,
    readonly currentVersion: string,
  ) {
    super(`This backup was made by Guestroll ${backupVersion}, newer than this instance (${currentVersion}): update Guestroll first, then restore it`);
  }
}

/** Refuses a manifest written by a newer release. A manifest without a version (hand-made archives) passes. */
export function checkBackupVersion(manifest: { version?: unknown }, current: string = pkg.version): void {
  if (typeof manifest.version !== "string" || !/^v?\d+\.\d+\.\d+/.test(manifest.version)) return;
  if (compareVersions(manifest.version, current) > 0) throw new BackupTooNewError(manifest.version, current);
}

// The shapes of key this app writes: the only ones a backup holds, and the
// only ones a restore accepts from an archive.
const SAFE_KEY = /^[0-9a-f-]{36}\/(?:messages\/)?[0-9a-z.-]+$/;
const BOOK_KEY = /^[0-9a-f-]{36}\/books\/[0-9a-f-]{36}\.pdf$/;

const tmpPath = (name: string) => path.join(/*turbopackIgnore: true*/ config.dataDir, `.${name}-${newId()}.tmp`);

/**
 * The backup archive as a stream. `done` settles once every file went in (and
 * the database snapshot is removed), or with the error that stopped it.
 */
async function createArchive(): Promise<{ zip: ZipArchive; manifest: Manifest; done: Promise<void> }> {
  const dbCopy = tmpPath("backup-db");
  await snapshotDb(dbCopy);
  const files: { key: string; size: number }[] = [];
  for await (const item of storage().list()) {
    if (item.key.startsWith(".")) continue;
    // Photo books are made again from the photos in a minute: not worth their gigabytes in every backup.
    if (BOOK_KEY.test(item.key)) continue;
    // Something else in the bucket or folder: a restore would refuse the whole archive.
    if (SAFE_KEY.test(item.key)) files.push(item);
    else console.warn(`[backup] skipped ${JSON.stringify(item.key)}: not a file Guestroll stores`);
  }
  const manifest: Manifest = {
    app: "guestroll",
    version: pkg.version,
    createdAt: new Date().toISOString(),
    storage: storage().name,
    files: files.length,
    bytes: files.reduce((n, f) => n + f.size, 0),
  };

  const zip = new ZipArchive({ zlib: { level: 1 } });
  zip.on("warning", (error: Error) => console.warn("[backup]", error));
  zip.append(JSON.stringify(manifest, null, 2), { name: "manifest.json" });
  // Read here rather than with zip.file(): a file archiver opens itself stays
  // open if the download is cancelled halfway through it.
  if (!config.sessionSecret && fs.existsSync(/*turbopackIgnore: true*/ config.secretFile)) {
    zip.append(await fsp.readFile(/*turbopackIgnore: true*/ config.secretFile), { name: "session-secret" });
  }

  const done = (async () => {
    await appendStream(zip, fs.createReadStream(/*turbopackIgnore: true*/ dbCopy), { name: "guestroll.db" });
    for (const file of files) {
      if (zip.destroyed) throw new ArchiveCancelled();
      // Null only when the file was deleted since it was listed. Any other
      // failure (a 5xx from S3, a dropped connection) fails the backup: one
      // recorded as good with files missing would let the good ones be pruned.
      const opened = await storage().open(file.key);
      if (!opened) continue;
      // Photos and voice notes are already compressed.
      await appendStream(zip, opened.stream, { name: `uploads/${file.key}`, store: true });
    }
    await finalizeArchive(zip);
  })()
    .catch((error) => {
      // Not abort(): it ends the stream as if the archive were whole, and a
      // download or the scheduled backup's file would look complete.
      zip.destroy(error instanceof Error ? error : new Error(String(error)));
      throw error;
    })
    // Cancelled or not, the snapshot goes.
    .finally(() => fsp.rm(dbCopy, { force: true }));
  return { zip, manifest, done };
}

// Milliseconds included: two backups in the same second must not share a name.
export const backupName = (createdAt: string) => `guestroll-backup-${createdAt.slice(0, 23).replace(/[:T.]/g, "-")}.zip`;

export async function backupResponse(): Promise<Response> {
  const { zip, manifest, done } = await createArchive();
  done.catch((error) => {
    if (!(error instanceof ArchiveCancelled)) console.error("[backup]", error);
  });
  const stamp = manifest.createdAt.slice(0, 16).replace(/[:T]/g, "-");
  return new Response(Readable.toWeb(zip) as ReadableStream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="guestroll-backup-${stamp}.zip"`,
      "Cache-Control": "private, no-store",
    },
  });
}

const openZip = (file: string) =>
  new Promise<yauzl.ZipFile>((resolve, reject) => yauzl.open(file, { lazyEntries: true, autoClose: false }, (err, zip) => (err ? reject(err) : resolve(zip!))));

const readEntry = (zip: yauzl.ZipFile, entry: yauzl.Entry) =>
  new Promise<Readable>((resolve, reject) => zip.openReadStream(entry, (err, stream) => (err ? reject(err) : resolve(stream!))));

async function* entries(zip: yauzl.ZipFile): AsyncIterable<yauzl.Entry> {
  while (true) {
    // One set of listeners per entry, removed once it settles: left in place,
    // they pile up past Node's limit of 10 (MaxListenersExceededWarning).
    const next = await new Promise<yauzl.Entry | null>((resolve, reject) => {
      const settle = (entry: yauzl.Entry | null, error?: Error) => {
        zip.off("entry", onEntry);
        zip.off("end", onEnd);
        zip.off("error", onError);
        if (error) reject(error);
        else resolve(entry);
      };
      const onEntry = (entry: yauzl.Entry) => settle(entry);
      const onEnd = () => settle(null);
      const onError = (error: Error) => settle(null, error);
      zip.on("entry", onEntry);
      zip.on("end", onEnd);
      zip.on("error", onError);
      zip.readEntry();
    });
    if (!next) return;
    yield next;
  }
}

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}


/** Saves the uploaded body to a temporary file first: a backup can be several GB. */
export async function saveUpload(body: ReadableStream<Uint8Array>): Promise<string> {
  const file = tmpPath("restore");
  await pipeline(Readable.fromWeb(body as import("node:stream/web").ReadableStream), fs.createWriteStream(/*turbopackIgnore: true*/ file, { mode: 0o600 }));
  return file;
}

/**
 * Replaces the database and every stored file with the archive's. Checks the
 * whole archive before touching anything: a bad file leaves the instance as it was.
 */
export async function restoreBackup(file: string): Promise<Manifest> {
  try {
    return await restore(file);
  } catch (error) {
    if (error instanceof BackupError) throw error;
    // yauzl refuses unsafe archives itself (`../` paths, bad headers): say so instead of a 500.
    throw new BackupError(`Unreadable archive (${(error as Error).message.slice(0, 120)})`);
  }
}

async function restore(file: string): Promise<Manifest> {
  const zip = await openZip(file);
  try {
    let manifest: Manifest | null = null;
    let hasDb = false;
    const keys: yauzl.Entry[] = [];
    for await (const entry of entries(zip)) {
      if (entry.fileName === "manifest.json") manifest = JSON.parse((await streamToBuffer(await readEntry(zip, entry))).toString("utf8"));
      else if (entry.fileName === "guestroll.db") hasDb = true;
      else if (entry.fileName.startsWith("uploads/") && !entry.fileName.endsWith("/")) {
        if (!SAFE_KEY.test(entry.fileName.slice("uploads/".length))) throw new BackupError(`Unexpected file in the archive: ${entry.fileName}`);
        keys.push(entry);
      }
    }
    if (manifest?.app !== "guestroll" || !hasDb) throw new BackupError("Not a Guestroll backup");
    // Before anything changes: restores only go forward (docs/stability.md).
    checkBackupVersion(manifest);
    zip.close();

    // Second pass, now that the archive is known to be ours.
    const second = await openZip(file);
    const dbTmp = tmpPath("restore-db");
    try {
      for await (const entry of entries(second)) {
        if (entry.fileName === "guestroll.db") {
          await pipeline(await readEntry(second, entry), fs.createWriteStream(/*turbopackIgnore: true*/ dbTmp, { mode: 0o640 }));
          const header = Buffer.alloc(16);
          const fd = await fsp.open(dbTmp, "r");
          await fd.read(header, 0, 16, 0);
          await fd.close();
          if (header.toString("latin1") !== "SQLite format 3\u0000") throw new BackupError("The database in the archive is damaged");
        }
      }

      // From here on the instance changes. Files first: if this fails halfway,
      // the old database still points at files that are mostly there.
      for await (const item of storage().list()) if (!item.key.startsWith(".")) await storage().delete(item.key);
      const third = await openZip(file);
      try {
        for await (const entry of entries(third)) {
          if (entry.fileName.startsWith("uploads/") && !entry.fileName.endsWith("/")) {
            const key = entry.fileName.slice("uploads/".length);
            if (!SAFE_KEY.test(key)) continue;
            await storage().put(key, await streamToBuffer(await readEntry(third, entry)), "application/octet-stream");
          } else if (entry.fileName === "session-secret" && !config.sessionSecret) {
            await fsp.writeFile(config.secretFile, (await streamToBuffer(await readEntry(third, entry))).toString("utf8").trim(), { mode: 0o600 });
            forgetSessionSecret();
          }
        }
      } finally {
        third.close();
      }

      closeDb();
      await fsp.rm(`${config.dbFile}-wal`, { force: true });
      await fsp.rm(`${config.dbFile}-shm`, { force: true });
      await fsp.rename(dbTmp, config.dbFile);
      // Face prints described the photos just replaced, and backups never carry any:
      // the restored events start without, the hosts index again if they want.
      dropFacesDb();
      getDb();
      return manifest;
    } finally {
      second.close();
      await fsp.rm(dbTmp, { force: true });
    }
  } finally {
    zip.close();
    await fsp.rm(file, { force: true });
  }
}

/** Keeps a disk from filling with abandoned uploads if a restore crashed. */
export async function cleanTempFiles(maxAgeMs = 86_400_000): Promise<void> {
  const now = Date.now();
  for (const name of await fsp.readdir(config.dataDir).catch(() => [] as string[])) {
    if (!name.endsWith(".tmp") || !name.startsWith(".")) continue;
    const full = path.join(config.dataDir, name);
    const stat = await fsp.stat(full).catch(() => null);
    if (stat && now - stat.mtimeMs > maxAgeMs) await fsp.rm(full, { force: true });
  }
}


/** Writes a backup to a file of the data folder, for the scheduled backups to send on. */
export async function writeBackupFile(): Promise<{ file: string; name: string; manifest: Manifest }> {
  const { zip, manifest, done } = await createArchive();
  const file = tmpPath("scheduled-backup");
  // Both settle either way: a failure on one side destroys the archive, which fails the other.
  const [written, filled] = await Promise.allSettled([pipeline(zip, fs.createWriteStream(/*turbopackIgnore: true*/ file, { mode: 0o600 })), done]);
  if (written.status === "rejected" || filled.status === "rejected") {
    // The caller never learns the file's name: remove the partial archive here.
    await fsp.rm(file, { force: true });
    // The archive's own error says what went wrong, unless it only saw the file fail.
    if (filled.status === "rejected" && !(filled.reason instanceof ArchiveCancelled)) throw filled.reason;
    throw written.status === "rejected" ? written.reason : (filled as PromiseRejectedResult).reason;
  }
  return { file, name: backupName(manifest.createdAt), manifest };
}
