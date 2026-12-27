import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ZipArchive } from "archiver";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => (env = await freshEnv({ SESSION_SECRET: "" })));
afterEach(() => env.cleanup());

async function download(dir: string): Promise<string> {
  const { backupResponse } = await import("@/lib/backup");
  const res = await backupResponse();
  const file = path.join(dir, `backup-${Date.now()}.zip`);
  await pipeline(Readable.fromWeb(res.body as import("node:stream/web").ReadableStream), fs.createWriteStream(file));
  return file;
}

async function zipOf(dir: string, files: Record<string, string>): Promise<string> {
  const file = path.join(dir, `crafted-${Date.now()}.zip`);
  const zip = new ZipArchive();
  const out = fs.createWriteStream(file);
  zip.pipe(out);
  for (const [name, body] of Object.entries(files)) zip.append(body, { name });
  await zip.finalize();
  await new Promise<void>((resolve) => out.on("close", () => resolve()));
  return file;
}

describe("backup and restore", () => {
  it("round-trips the database and every stored file", async () => {
    const events = await import("@/lib/events");
    const files = await import("@/lib/storage/files");
    const { storage } = await import("@/lib/storage");
    const kept = events.createEvent({ name: "Kept" });
    await files.writePhotoFiles(kept.id, "00000000-0000-0000-0000-000000000001", { original: Buffer.from("o"), display: Buffer.from("d"), thumb: Buffer.from("t") });
    await files.writeLogo(kept.id, Buffer.from("logo"));
    const backup = await download(env.dir);

    // Things change after the backup…
    const later = events.createEvent({ name: "Later" });
    await files.writeLogo(later.id, Buffer.from("later"));
    await events.deleteEvent(kept.id);

    // …and the restore brings the instance back to the backup.
    const { restoreBackup } = await import("@/lib/backup");
    const manifest = await restoreBackup(backup);
    expect(manifest).toMatchObject({ app: "guestroll", files: 4, storage: "local" });
    const { getEventById } = await import("@/lib/events");
    expect(getEventById(kept.id)?.name).toBe("Kept");
    expect(getEventById(later.id)).toBeUndefined();
    expect((await files.readLogo(kept.id))?.toString()).toBe("logo");
    expect(await storage().read(`${later.id}/logo.png`)).toBeNull();
    expect(fs.existsSync(backup)).toBe(false);
  });

  it("refuses archives that aren't Guestroll backups, without touching anything", async () => {
    const events = await import("@/lib/events");
    const { restoreBackup, BackupError } = await import("@/lib/backup");
    const event = events.createEvent({ name: "Untouched" });
    const notOurs = await zipOf(env.dir, { "manifest.json": JSON.stringify({ app: "other" }), "guestroll.db": "x" });
    await expect(restoreBackup(notOurs)).rejects.toBeInstanceOf(BackupError);
    const sneaky = await zipOf(env.dir, { "manifest.json": JSON.stringify({ app: "guestroll" }), "guestroll.db": "x", "uploads/../../etc/passwd": "x" });
    await expect(restoreBackup(sneaky)).rejects.toThrow(/Unexpected file|invalid relative path/);
    const damaged = await zipOf(env.dir, { "manifest.json": JSON.stringify({ app: "guestroll" }), "guestroll.db": "not sqlite at all" });
    await expect(restoreBackup(damaged)).rejects.toThrow(/damaged/);
    expect((await import("@/lib/events")).getEventById(event.id)?.name).toBe("Untouched");
  });

  it("refuses a backup made by a newer release, before touching anything", async () => {
    const events = await import("@/lib/events");
    const files = await import("@/lib/storage/files");
    const { restoreBackup, BackupTooNewError } = await import("@/lib/backup");
    const pkg = (await import("../../package.json")).default;
    const event = events.createEvent({ name: "Untouched" });
    await files.writeLogo(event.id, Buffer.from("logo"));
    const [major] = pkg.version.split(".");
    const newer = `${Number(major) + 1}.0.0`;
    const future = await zipOf(env.dir, { "manifest.json": JSON.stringify({ app: "guestroll", version: newer }), "guestroll.db": "x" });
    const error = await restoreBackup(future).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BackupTooNewError);
    expect(error).toMatchObject({ backupVersion: newer, currentVersion: pkg.version });
    expect((error as Error).message).toContain(`made by Guestroll ${newer}, newer than this instance (${pkg.version})`);
    expect(events.getEventById(event.id)?.name).toBe("Untouched");
    expect((await files.readLogo(event.id))?.toString()).toBe("logo");
  });

  it("restores a backup made by this release or an older one", async () => {
    const events = await import("@/lib/events");
    const event = events.createEvent({ name: "Kept" });
    const backup = await download(env.dir);
    const { restoreBackup, checkBackupVersion, BackupTooNewError } = await import("@/lib/backup");
    const pkg = (await import("../../package.json")).default;
    expect(await restoreBackup(backup)).toMatchObject({ version: pkg.version });
    expect(events.getEventById(event.id)?.name).toBe("Kept");

    // The rule itself, against a given current version.
    expect(() => checkBackupVersion({ version: "0.1.0" }, "1.0.0")).not.toThrow();
    expect(() => checkBackupVersion({ version: "0.11.0" }, "1.0.0")).not.toThrow();
    expect(() => checkBackupVersion({ version: "1.0.0" }, "1.0.0")).not.toThrow();
    expect(() => checkBackupVersion({ version: "1.0.0-rc.1" }, "1.0.0")).not.toThrow();
    expect(() => checkBackupVersion({ version: "1.0.1" }, "1.0.0")).toThrow(BackupTooNewError);
    expect(() => checkBackupVersion({ version: "1.1.0" }, "1.0.5")).toThrow(BackupTooNewError);
    expect(() => checkBackupVersion({ version: "2.0.0" }, "1.9.9")).toThrow(BackupTooNewError);
    // No version, or not one: hand-made archives keep the other checks only.
    expect(() => checkBackupVersion({}, "1.0.0")).not.toThrow();
    expect(() => checkBackupVersion({ version: 3 }, "1.0.0")).not.toThrow();
    expect(() => checkBackupVersion({ version: "latest" }, "1.0.0")).not.toThrow();
  });

  it("carries the generated session secret, so sealed settings still open", async () => {
    const { seal, open } = await import("@/lib/crypto/secretBox");
    const { writeSetting, readSetting } = await import("@/lib/settings");
    writeSetting("probe", seal("still readable"));
    const backup = await download(env.dir);
    fs.writeFileSync(path.join(env.dir, ".session-secret"), "another-secret-of-at-least-thirty-two-characters");
    (await import("@/lib/auth/secret")).forgetSessionSecret();
    const { restoreBackup } = await import("@/lib/backup");
    await restoreBackup(backup);
    expect(open(readSetting("probe")!)).toBe("still readable");
  });
});

describe("backup downloads", () => {
  const openFds = () => (fs.existsSync("/proc/self/fd") ? fs.readdirSync("/proc/self/fd").length : null);
  const snapshots = () => fs.readdirSync(env.dir).filter((name) => name.startsWith(".backup-db-"));
  async function eventually(check: () => boolean): Promise<boolean> {
    for (let i = 0; i < 100; i++) {
      if (check()) return true;
      await new Promise((r) => setTimeout(r, 20));
    }
    return check();
  }

  it("cancelled, closes its files and removes the database snapshot", async () => {
    const events = await import("@/lib/events");
    const files = await import("@/lib/storage/files");
    const event = events.createEvent({ name: "Big" });
    for (let i = 1; i <= 4; i++) {
      const id = `00000000-0000-0000-0000-00000000000${i}`;
      await files.writePhotoFiles(event.id, id, { original: crypto.randomBytes(2_000_000), display: Buffer.from("d"), thumb: Buffer.from("t") });
    }
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { backupResponse } = await import("@/lib/backup");
    const before = openFds();

    for (let round = 0; round < 5; round++) {
      const reader = (await backupResponse()).body!.getReader();
      expect((await reader.read()).done).toBe(false);
      await reader.cancel();
    }

    expect(await eventually(() => snapshots().length === 0)).toBe(true);
    if (before !== null) expect(await eventually(() => openFds()! <= before)).toBe(true);
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
    // A complete one still restores.
    const { restoreBackup } = await import("@/lib/backup");
    expect(await restoreBackup(await download(env.dir))).toMatchObject({ files: 12 });
    expect(snapshots()).toEqual([]);
  });

  it("leaves out files Guestroll doesn't store, so the backup still restores", async () => {
    const events = await import("@/lib/events");
    const files = await import("@/lib/storage/files");
    const event = events.createEvent({ name: "Stray" });
    await files.writeLogo(event.id, Buffer.from("logo"));
    // Dropped in the uploads folder by hand: a restore would refuse an archive holding it.
    fs.writeFileSync(path.join(env.dir, "uploads", "notes about the party.txt"), "x");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const backup = await download(env.dir);
    expect(warn).toHaveBeenCalledWith('[backup] skipped "notes about the party.txt": not a file Guestroll stores');
    warn.mockRestore();
    const { restoreBackup } = await import("@/lib/backup");
    expect(await restoreBackup(backup)).toMatchObject({ files: 1 });
    expect((await files.readLogo(event.id))?.toString()).toBe("logo");
  });

  it("restores many files without piling up listeners", async () => {
    const events = await import("@/lib/events");
    const files = await import("@/lib/storage/files");
    const event = events.createEvent({ name: "Many" });
    for (let i = 10; i < 30; i++) {
      await files.writePhotoFiles(event.id, `00000000-0000-0000-0000-0000000000${i}`, { original: Buffer.from(`o${i}`), display: Buffer.from("d"), thumb: Buffer.from("t") });
    }
    const warnings: Error[] = [];
    const onWarning = (warning: Error) => warnings.push(warning);
    process.on("warning", onWarning);
    try {
      const { restoreBackup } = await import("@/lib/backup");
      expect(await restoreBackup(await download(env.dir))).toMatchObject({ files: 60 });
      // Warnings are emitted on the next tick.
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      process.off("warning", onWarning);
    }
    expect(warnings.filter((w) => w.name === "MaxListenersExceededWarning")).toEqual([]);
  });
});

describe("retention", () => {
  it("warns a week before, then deletes ended events; open-ended ones stay", async () => {
    vi.stubEnv("ADMIN_EMAIL", "host@x.test");
    const events = await import("@/lib/events");
    const { endEvent } = await import("@/lib/mail/automation");
    const { runRetention, saveRetentionDays, purgeDate } = await import("@/lib/retention");
    const DAY = 86_400_000;
    const t0 = Date.UTC(2026, 9, 1);
    const ended = events.createEvent({ name: "Ended" });
    endEvent(ended, t0);
    const open = events.createEvent({ name: "Open" });

    expect(await runRetention(t0 + 100 * DAY)).toEqual({ warned: 0, purged: 0 });
    saveRetentionDays(30);
    expect(purgeDate(events.getEventById(ended.id)!)).toBe(t0 + 30 * DAY);
    expect(await runRetention(t0 + 20 * DAY)).toEqual({ warned: 0, purged: 0 });
    expect((await runRetention(t0 + 24 * DAY)).warned).toBe(1);
    expect((await runRetention(t0 + 25 * DAY)).warned).toBe(0);
    expect(await runRetention(t0 + 30 * DAY)).toEqual({ warned: 0, purged: 1 });
    expect(events.getEventById(ended.id)).toBeUndefined();
    expect(events.getEventById(open.id)).toBeDefined();
  });

  it("counts from the last end when the event was reopened, and warns again", async () => {
    vi.stubEnv("ADMIN_EMAIL", "host@x.test");
    const events = await import("@/lib/events");
    const { endEvent } = await import("@/lib/mail/automation");
    const { runRetention, saveRetentionDays } = await import("@/lib/retention");
    const DAY = 86_400_000;
    const t0 = Date.now();
    saveRetentionDays(30);
    const event = events.createEvent({ name: "Reopened" });
    endEvent(events.updateEvent(event.id, { uploadsOpen: false })!, t0);
    expect((await runRetention(t0 + 24 * DAY)).warned).toBe(1);

    // Reopened before the purge: nothing is deleted while it runs.
    events.updateEvent(event.id, { uploadsOpen: true });
    expect(events.getEventById(event.id)!.endedAt).toBeNull();
    expect(await runRetention(t0 + 31 * DAY)).toEqual({ warned: 0, purged: 0 });

    const t1 = t0 + 40 * DAY;
    endEvent(events.updateEvent(event.id, { uploadsOpen: false })!, t1);
    expect(await runRetention(t1 + 20 * DAY)).toEqual({ warned: 0, purged: 0 });
    expect((await runRetention(t1 + 24 * DAY)).warned).toBe(1);
    expect((await runRetention(t1 + 25 * DAY)).warned).toBe(0);
    expect(await runRetention(t1 + 30 * DAY)).toEqual({ warned: 0, purged: 1 });
  });
});
