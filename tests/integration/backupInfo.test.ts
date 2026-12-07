import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => {
  env = await freshEnv({ BACKUP_CRON: "0 4 * * *", BACKUP_KEEP: "3" });
  process.env.BACKUP_DIR = path.join(env.dir, "backups");
});
afterEach(() => {
  delete process.env.BACKUP_DIR;
  env.cleanup();
});

describe("backup info", () => {
  it("estimates storage from the database for the page, and walks it for the API", async () => {
    const { backupInfo } = await import("@/lib/backupInfo");
    const events = await import("@/lib/events");
    const photos = await import("@/lib/photos");
    const { storage } = await import("@/lib/storage");
    const event = events.createEvent({ name: "Info" });
    for (const bytes of [1000, 2500]) photos.insertPhoto({ id: crypto.randomUUID(), eventId: event.id, guestId: "g", guestName: null, width: 1, height: 1, bytes, status: "visible" });
    await storage().put(`${event.id}/x/original.jpg`, Buffer.alloc(10), "image/jpeg");
    fs.mkdirSync(process.env.BACKUP_DIR!, { recursive: true });
    fs.writeFileSync(path.join(process.env.BACKUP_DIR!, "guestroll-backup-2026-06-20-0400.zip"), "zip");

    const page = await backupInfo({ walk: false });
    expect(page).toMatchObject({ estimated: true, files: 2, bytes: 3500, scheduleFromEnv: true, schedule: { enabled: true, cron: "0 4 * * *", keep: 3 }, lastRun: null });
    expect(page.stored.map((b) => b.name)).toEqual(["guestroll-backup-2026-06-20-0400.zip"]);
    // Known once the schedule runs (at server start); none in a test.
    expect(page).toHaveProperty("nextRun");

    const api = await backupInfo({ walk: true });
    expect(api).toMatchObject({ estimated: false, files: 1, bytes: 10 });
    // The documented fields stay.
    for (const key of ["files", "bytes", "storage", "retentionDays", "schedule", "scheduleFromEnv", "target", "lastRun", "nextRun", "stored"]) expect(api).toHaveProperty(key);
  });
});
