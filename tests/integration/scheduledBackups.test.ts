import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
let backups: string;
beforeEach(async () => {
  env = await freshEnv({ ADMIN_EMAIL: "host@x.test", SESSION_SECRET: "" });
  backups = path.join(env.dir, "elsewhere");
  process.env.BACKUP_DIR = backups;
});
afterEach(() => {
  delete process.env.BACKUP_DIR;
  env.cleanup();
});

describe("scheduled backups", () => {
  it("write to the destination and keep only the newest", async () => {
    const { saveSchedule, runBackup, listStoredBackups, getSchedule } = await import("@/lib/backupSchedule");
    const events = await import("@/lib/events");
    events.createEvent({ name: "Kept" });
    saveSchedule({ enabled: false, cron: "0 3 * * *", keep: 2 });
    for (let i = 0; i < 3; i++) {
      const run = await runBackup("manual");
      expect(run).toMatchObject({ ok: true, name: expect.stringMatching(/^guestroll-backup-[0-9-]+\.zip$/) });
    }
    const stored = await listStoredBackups();
    expect(stored).toHaveLength(2);
    expect(fs.readdirSync(backups).sort()).toEqual(stored.map((b) => b.name).sort());
    expect(getSchedule().keep).toBe(2);
    // No temporary file left in the data folder.
    expect(fs.readdirSync(env.dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("restore from the list", async () => {
    const { runBackup, restoreStoredBackup } = await import("@/lib/backupSchedule");
    const events = await import("@/lib/events");
    const kept = events.createEvent({ name: "Before" });
    const { name } = await runBackup();
    const later = events.createEvent({ name: "After" });
    await restoreStoredBackup(name!);
    const fresh = await import("@/lib/events");
    expect(fresh.getEventById(kept.id)?.name).toBe("Before");
    expect(fresh.getEventById(later.id)).toBeUndefined();
    await expect(restoreStoredBackup("../../etc/passwd")).rejects.toThrow(/Unknown backup/);
  });

  it("alert the owners when a backup fails", async () => {
    // A file where the folder should be: writing fails.
    fs.writeFileSync(backups, "not a folder");
    const { runBackup, lastRun } = await import("@/lib/backupSchedule");
    const { outboxSummary } = await import("@/lib/mail/outbox");
    await expect(runBackup("scheduled")).rejects.toThrow();
    expect(lastRun()).toMatchObject({ ok: false, error: expect.any(String) });
    expect(outboxSummary().recent[0]).toMatchObject({ to: "host@x.test", kind: "alert:backup" });
  });

  it("fail, and keep the older backups, when a stored file can't be read", async () => {
    const crypto = await import("node:crypto");
    const { saveSchedule, runBackup, listStoredBackups, lastRun } = await import("@/lib/backupSchedule");
    const { storage } = await import("@/lib/storage");
    const { outboxSummary } = await import("@/lib/mail/outbox");
    const key = `${crypto.randomUUID()}/photo.jpg`;
    await storage().put(key, Buffer.from("jpeg"), "image/jpeg");
    saveSchedule({ enabled: false, cron: "0 3 * * *", keep: 2 });
    await runBackup("manual");
    await runBackup("manual");
    const before = (await listStoredBackups()).map((b) => b.name);
    expect(before).toHaveLength(2);

    // S3 answering 503 (a missing file answers null, and is skipped).
    const driver = storage();
    const open = driver.open.bind(driver);
    vi.spyOn(driver, "open").mockImplementation((k, range) => (k === key ? Promise.reject(new Error("S3 answered 503")) : open(k, range)));
    await expect(runBackup("scheduled")).rejects.toThrow("S3 answered 503");
    expect(lastRun()).toMatchObject({ ok: false, error: "S3 answered 503" });
    expect(outboxSummary().recent[0]).toMatchObject({ to: "host@x.test", kind: "alert:backup" });
    // Nothing pruned, nothing incomplete stored, no partial file left behind.
    expect((await listStoredBackups()).map((b) => b.name)).toEqual(before);
    expect(fs.readdirSync(env.dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("break the backup download, rather than finish it, when a stored file can't be read", async () => {
    const crypto = await import("node:crypto");
    const { storage } = await import("@/lib/storage");
    const { backupResponse } = await import("@/lib/backup");
    const key = `${crypto.randomUUID()}/photo.jpg`;
    await storage().put(key, Buffer.from("jpeg"), "image/jpeg");
    vi.spyOn(storage(), "open").mockRejectedValue(new Error("S3 answered 503"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect((await backupResponse()).arrayBuffer()).rejects.toThrow();
    // Logged once the snapshot is removed, a moment after the stream breaks.
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith("[backup]", expect.objectContaining({ message: "S3 answered 503" })));
    error.mockRestore();
  });

  it("validate schedules and know the next run", async () => {
    const { validCron, saveSchedule, nextBackupAt, startBackupSchedule } = await import("@/lib/backupSchedule");
    expect(validCron("0 3 * * *")).toBe(true);
    expect(validCron("*/5 * * * * *")).toBe(false);
    expect(validCron("not cron")).toBe(false);
    saveSchedule({ enabled: true, cron: "0 3 * * *", keep: 7 });
    const next = nextBackupAt()!;
    expect(next).toBeGreaterThan(Date.now());
    expect(next - Date.now()).toBeLessThanOrEqual(86_400_000);
    saveSchedule({ enabled: false, cron: "0 3 * * *", keep: 7 });
    expect(nextBackupAt()).toBeNull();
    startBackupSchedule();
  });
});
