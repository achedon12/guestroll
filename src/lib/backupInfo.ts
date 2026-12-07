import "server-only";
import { count, isNotNull, sql } from "drizzle-orm";
import type { BackupState } from "@/lib/backupTypes";
import { getSchedule, lastRun, listStoredBackups, nextBackupAt, scheduleFromEnv, targetDescription } from "@/lib/backupSchedule";
import { getDb } from "@/lib/db/client";
import { messages, photos } from "@/lib/db/schema";
import { getRetentionDays } from "@/lib/retention";
import { storage } from "@/lib/storage";

/** Every file in storage and their total size: one listing of the whole storage (paginated calls on a bucket). */
async function walkStorage(): Promise<{ files: number; bytes: number }> {
  let files = 0;
  let bytes = 0;
  for await (const item of storage().list()) {
    if (item.key.startsWith(".")) continue;
    files++;
    bytes += item.size;
  }
  return { files, bytes };
}

/** What the database knows: originals of photos and videos, and voice notes. Thumbnails and logos aren't counted. */
function estimateStorage(): { files: number; bytes: number } {
  const db = getDb();
  const p = db.select({ n: count(), bytes: sql<number>`coalesce(sum(${photos.bytes}), 0)` }).from(photos).get();
  const v = db.select({ n: count(), bytes: sql<number>`coalesce(sum(${messages.audioBytes}), 0)` }).from(messages).where(isNotNull(messages.audioBytes)).get();
  return { files: (p?.n ?? 0) + (v?.n ?? 0), bytes: Number(p?.bytes ?? 0) + Number(v?.bytes ?? 0) };
}

/**
 * One source for the backup section: the settings page renders it on the
 * server, and `GET /api/admin/backup` returns it. `walk` lists the storage for
 * exact numbers (the API's documented `files` and `bytes`); without it, the
 * database gives an estimate at no cost.
 */
export async function backupInfo({ walk }: { walk: boolean }): Promise<BackupState> {
  const [contents, stored] = await Promise.all([walk ? walkStorage() : estimateStorage(), listStoredBackups()]);
  return {
    ...contents,
    estimated: !walk,
    storage: storage().name,
    retentionDays: getRetentionDays(),
    schedule: getSchedule(),
    scheduleFromEnv: scheduleFromEnv(),
    target: targetDescription(),
    lastRun: lastRun(),
    nextRun: nextBackupAt(),
    stored,
  };
}
