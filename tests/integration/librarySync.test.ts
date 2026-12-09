import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { startFakeImmich, type FakeImmich } from "../fakes/immich";
import { startFakeWebdav, type FakeWebdav } from "../fakes/webdav";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
// The fake servers listen on 127.0.0.1: the loopback is off by default, as for an operator without LIBRARY_ALLOW_LOOPBACK.
const LOOPBACK = { LIBRARY_ALLOW_LOOPBACK: "true" };
let immich: FakeImmich | undefined;
let webdav: FakeWebdav | undefined;

afterEach(async () => {
  env?.cleanup();
  await immich?.close();
  await webdav?.close();
  immich = webdav = env = undefined;
});

let seed = 0;
/** An event with `visible` published photos (each a different image), plus one pending and one hidden. */
async function eventWithPhotos(name: string, visible: number) {
  const events = await import("@/lib/events");
  const photos = await import("@/lib/photos");
  const { processPhoto } = await import("@/lib/images/process");
  const { writePhotoFiles } = await import("@/lib/storage/files");
  const event = events.updateEvent(events.createEvent({ name }).id, { eventDate: "2026-10-17" })!;
  const add = async (status: "visible" | "pending" | "hidden") => {
    seed++;
    const p = await processPhoto(await sharp({ create: { width: 320, height: 240, channels: 3, background: { r: (seed * 37) % 256, g: (seed * 91) % 256, b: (seed * 13) % 256 } } }).jpeg().toBuffer());
    const id = crypto.randomUUID();
    await writePhotoFiles(event.id, id, p.files);
    photos.insertPhoto({ id, eventId: event.id, guestId: "g", guestName: "Camille", width: p.width, height: p.height, bytes: 1, status });
    return id;
  };
  const ids: string[] = [];
  for (let i = 0; i < visible; i++) ids.push(await add("visible"));
  const pending = await add("pending");
  const hidden = await add("hidden");
  return { event, ids, pending, hidden, add };
}

async function items(eventId?: string) {
  const { getDb } = await import("@/lib/db/client");
  const { librarySyncItems } = await import("@/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  const query = getDb().select().from(librarySyncItems);
  return eventId ? query.where(eq(librarySyncItems.eventId, eventId)).all() : query.all();
}

/** Makes every waiting row due now, as if its delay had passed. */
async function fastForward() {
  const { getDb } = await import("@/lib/db/client");
  const { librarySyncItems } = await import("@/lib/db/schema");
  getDb().update(librarySyncItems).set({ nextAttemptAt: 0 }).run();
}

async function setUpImmich(options: Parameters<typeof startFakeImmich>[0] = {}) {
  immich = await startFakeImmich(options);
  const settings = await import("@/lib/library/settings");
  settings.saveImmichSettings({ url: immich.url, apiKey: immich.apiKey });
  return immich;
}

const target = { enabled: true, auto: true, scope: "visible" as const, videos: true, album: "Julie & Thomas" };

describe("library sync to Immich", () => {
  it("sends the published photos into the album, once, and never the pending or hidden ones", async () => {
    env = await freshEnv(LOOPBACK);
    const server = await setUpImmich();
    const sync = await import("@/lib/library/sync");
    const { event, ids, pending, hidden } = await eventWithPhotos("Julie & Thomas", 3);
    sync.saveTarget(event.id, "immich", target);

    expect(sync.sendNow(event.id, "immich")).toBe(3);
    expect(await sync.runLibrarySync()).toBe(3);

    expect(server.assets.size).toBe(3);
    const [album] = [...server.albums.values()];
    expect(album.albumName).toBe("Julie & Thomas");
    expect(album.assetIds.size).toBe(3);
    const rows = await items(event.id);
    expect(rows.map((r) => r.photoId).sort()).toEqual([...ids].sort());
    expect(rows.every((r) => r.status === "sent" && server.assets.has(r.remoteId!))).toBe(true);
    expect(rows.map((r) => r.photoId)).not.toContain(pending);
    expect(rows.map((r) => r.photoId)).not.toContain(hidden);
    // The fields Immich 3 requires, and the stable name.
    const asset = [...server.assets.values()][0];
    expect(asset.fields.fileCreatedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(asset.fields.deviceAssetId).toBeUndefined();
    expect(asset.filename).toMatch(/^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d-camille-[0-9a-f]{8}\.jpg$/);

    // Sending again sends nothing: the queue knows what is there.
    expect(sync.sendNow(event.id, "immich")).toBe(0);
    await sync.runLibrarySync();
    expect(server.uploads).toBe(3);
    expect(sync.listTargets(event).find((t) => t.destination === "immich")).toMatchObject({ sent: 3, pending: 0, failed: 0, lastError: null });
  });

  it("reuses an album of the same name, and makes no copy after a crash between the upload and the record", async () => {
    env = await freshEnv(LOOPBACK);
    const server = await setUpImmich();
    const sync = await import("@/lib/library/sync");
    const { event } = await eventWithPhotos("Party", 2);
    server.albums.set("existing-album", { albumName: "Julie & Thomas", assetIds: new Set() });
    sync.saveTarget(event.id, "immich", target);
    sync.sendNow(event.id, "immich");
    await sync.runLibrarySync();
    expect(server.albums.size).toBe(1);
    expect(server.albums.get("existing-album")!.assetIds.size).toBe(2);

    // The process died right after Immich took the photos: the rows still say pending.
    const { getDb } = await import("@/lib/db/client");
    const { librarySyncItems } = await import("@/lib/db/schema");
    getDb().update(librarySyncItems).set({ status: "pending", remoteId: null, sentAt: null }).run();
    // A restart: the module and its state are fresh, the database is the same.
    const { vi } = await import("vitest");
    vi.resetModules();
    const again = await import("@/lib/library/sync");
    expect(await again.runLibrarySync()).toBe(2);
    expect(server.uploads).toBe(4);
    expect(server.assets.size).toBe(2);
    expect(server.albums.get("existing-album")!.assetIds.size).toBe(2);
  });

  it("makes the album again when it was deleted in Immich", async () => {
    env = await freshEnv(LOOPBACK);
    const server = await setUpImmich();
    const sync = await import("@/lib/library/sync");
    const { event, add } = await eventWithPhotos("Party", 1);
    sync.saveTarget(event.id, "immich", target);
    sync.sendNow(event.id, "immich");
    await sync.runLibrarySync();
    server.albums.clear();
    await add("visible");
    sync.enqueueAutomatic();
    await sync.runLibrarySync();
    expect([...server.albums.values()].map((a) => [a.albumName, a.assetIds.size])).toEqual([["Julie & Thomas", 1]]);
  });

  it("retries with growing delays, gives up after six failures and alerts the owners once", async () => {
    env = await freshEnv({ ...LOOPBACK, ADMIN_EMAIL: "host@example.test" });
    const server = await setUpImmich();
    const sync = await import("@/lib/library/sync");
    const { saveWebhook } = await import("@/lib/webhooks/settings");
    saveWebhook(null, { name: "ntfy", type: "json", url: "https://hooks.example.test/x", secret: "", kinds: ["library_sync_failed"], enabled: true });
    const { event } = await eventWithPhotos("Party", 1);
    sync.saveTarget(event.id, "immich", target);
    server.failUploads(503, 100);
    const before = Date.now();
    sync.sendNow(event.id, "immich");

    await sync.runLibrarySync();
    let [row] = await items(event.id);
    expect(row).toMatchObject({ status: "pending", attempts: 1 });
    expect(row.lastError).toBe("Immich answered HTTP 503: Simulated failure");
    expect(row.nextAttemptAt).toBeGreaterThanOrEqual(before + 60_000);
    // Not due yet: nothing is tried.
    await sync.runLibrarySync();
    expect(server.uploads).toBe(1);

    for (let i = 2; i <= sync.MAX_ATTEMPTS; i++) {
      await fastForward();
      await sync.runLibrarySync();
    }
    [row] = await items(event.id);
    expect(row).toMatchObject({ status: "failed", attempts: 6 });
    expect(sync.listTargets(event).find((t) => t.destination === "immich")).toMatchObject({ sent: 0, failed: 1, lastError: "Immich answered HTTP 503: Simulated failure" });

    const { getDb } = await import("@/lib/db/client");
    const { outbox, webhookDeliveries } = await import("@/lib/db/schema");
    const mails = getDb().select().from(outbox).all().filter((m) => m.kind === "alert:library");
    expect(mails.map((m) => m.to)).toEqual(["host@example.test"]);
    expect(mails[0].text).toContain("Immich answered HTTP 503");
    expect(getDb().select().from(webhookDeliveries).all().map((d) => d.kind)).toEqual(["library_sync_failed"]);

    // A failed photo isn't retried on its own; "Send now" starts it over.
    await fastForward();
    await sync.runLibrarySync();
    expect(server.uploads).toBe(6);
    server.failUploads(0, 0);
    sync.sendNow(event.id, "immich");
    await sync.runLibrarySync();
    expect((await items(event.id))[0]).toMatchObject({ status: "sent", lastError: null });
  });

  it("stops at the first failure of a pass instead of trying every photo against a server that is down", async () => {
    env = await freshEnv(LOOPBACK);
    const server = await setUpImmich();
    const sync = await import("@/lib/library/sync");
    const { event } = await eventWithPhotos("Party", 5);
    sync.saveTarget(event.id, "immich", target);
    server.failUploads(502, 1);
    sync.sendNow(event.id, "immich");
    await sync.runLibrarySync();
    expect(server.uploads).toBe(1);
    const rows = await items(event.id);
    expect(rows.filter((r) => r.attempts === 0)).toHaveLength(4);
  });

  it("automatic mode picks up newly published photos, following the event's choices", async () => {
    env = await freshEnv(LOOPBACK);
    const server = await setUpImmich();
    const sync = await import("@/lib/library/sync");
    const photos = await import("@/lib/photos");
    const { event, ids, pending } = await eventWithPhotos("Party", 2);
    sync.saveTarget(event.id, "immich", { ...target, scope: "favorites", album: "" });
    photos.setFavorite([ids[0]], event.id, true);

    expect(sync.enqueueAutomatic()).toBe(1);
    await sync.runLibrarySync();
    expect(server.assets.size).toBe(1);
    expect(server.albums.size).toBe(0);

    // Approved and made a favorite later: it goes on the next tick.
    photos.setPhotoStatus([pending], event.id, "visible");
    photos.setFavorite([pending], event.id, true);
    expect(sync.enqueueAutomatic()).toBe(1);
    await sync.runLibrarySync();
    expect(server.assets.size).toBe(2);

    // Off: nothing is picked up on its own any more.
    sync.saveTarget(event.id, "immich", { ...target, auto: false, scope: "visible" });
    expect(sync.enqueueAutomatic()).toBe(0);
  });

  it("drops a queued photo hidden before it left, and never deletes anything already sent", async () => {
    env = await freshEnv(LOOPBACK);
    const server = await setUpImmich();
    const sync = await import("@/lib/library/sync");
    const photos = await import("@/lib/photos");
    const { event, ids } = await eventWithPhotos("Party", 2);
    sync.saveTarget(event.id, "immich", target);
    sync.sendNow(event.id, "immich");
    await sync.runLibrarySync();
    // Hidden after it was sent: it stays in Immich; the record stays too.
    photos.setPhotoStatus([ids[0]], event.id, "hidden");
    expect(server.assets.size).toBe(2);
    await photos.deletePhotos([ids[1]], event.id);
    expect(server.assets.size).toBe(2);
    expect((await items(event.id)).map((r) => r.photoId)).toEqual([ids[0]]);

    // Queued, then hidden before its turn: it leaves the queue unsent.
    const { getDb } = await import("@/lib/db/client");
    const { librarySyncItems } = await import("@/lib/db/schema");
    getDb().delete(librarySyncItems).run();
    photos.setPhotoStatus([ids[0]], event.id, "visible");
    expect(sync.enqueueAutomatic()).toBe(1);
    photos.setPhotoStatus([ids[0]], event.id, "hidden");
    const uploads = server.uploads;
    await sync.runLibrarySync();
    expect(server.uploads).toBe(uploads);
    expect(await items(event.id)).toEqual([]);
  });

  it("sends the device fields an Immich older than 3 requires", async () => {
    env = await freshEnv(LOOPBACK);
    const server = await setUpImmich({ version: [2, 5, 0] });
    const sync = await import("@/lib/library/sync");
    const { event, ids } = await eventWithPhotos("Party", 1);
    sync.saveTarget(event.id, "immich", target);
    sync.sendNow(event.id, "immich");
    await sync.runLibrarySync();
    expect([...server.assets.values()][0].fields).toMatchObject({ deviceAssetId: `guestroll-${ids[0]}`, deviceId: "guestroll" });
  });

  it("tests the connection, and says which permission is missing", async () => {
    env = await freshEnv(LOOPBACK);
    const server = await setUpImmich();
    const { testImmich } = await import("@/lib/library/immich");
    await expect(testImmich({ url: server.url, apiKey: server.apiKey })).resolves.toEqual({ version: "3.4.2", user: "Léa" });
    await expect(testImmich({ url: server.url, apiKey: "wrong" })).rejects.toThrow("The API key was refused (HTTP 401)");
    await expect(testImmich({ url: `${server.url}/nothing`, apiKey: server.apiKey })).rejects.toThrow("This address answered HTTP 401: it isn't an Immich server");
  });
});

describe("library sync to Nextcloud / WebDAV", () => {
  it("puts each photo once at a stable path, and a new folder starts the event over there", async () => {
    env = await freshEnv(LOOPBACK);
    webdav = await startFakeWebdav();
    const settings = await import("@/lib/library/settings");
    const sync = await import("@/lib/library/sync");
    settings.saveWebdavSettings({ url: webdav.url, user: webdav.user, password: webdav.password, folder: "Photos/Guestroll" });
    const { event } = await eventWithPhotos("Julie & Thomas", 2);
    sync.saveTarget(event.id, "webdav", { ...target, album: "2026-10-17 Julie & Thomas" });
    sync.sendNow(event.id, "webdav");
    expect(await sync.runLibrarySync()).toBe(2);
    const paths = [...webdav.files.keys()];
    expect(paths).toHaveLength(2);
    for (const path of paths) expect(path).toMatch(/^\/remote\.php\/dav\/files\/lea\/Photos\/Guestroll\/2026-10-17 Julie & Thomas\/\d{4}-\d\d-\d\d_[\d-]+-camille-[0-9a-f]{8}\.jpg$/);

    sync.sendNow(event.id, "webdav");
    await sync.runLibrarySync();
    expect(webdav.puts).toBe(2);

    sync.saveTarget(event.id, "webdav", { ...target, album: "Wedding" });
    sync.sendNow(event.id, "webdav");
    await sync.runLibrarySync();
    expect(webdav.puts).toBe(4);
    expect([...webdav.files.keys()].filter((p) => p.includes("/Wedding/"))).toHaveLength(2);
    // The old folder is left alone.
    expect(webdav.files.size).toBe(4);
  });

  it("a wrong password is a readable error, and moving to another server forgets what was sent", async () => {
    env = await freshEnv(LOOPBACK);
    webdav = await startFakeWebdav();
    const settings = await import("@/lib/library/settings");
    const sync = await import("@/lib/library/sync");
    settings.saveWebdavSettings({ url: webdav.url, user: webdav.user, password: "wrong", folder: "" });
    const { event } = await eventWithPhotos("Party", 1);
    sync.saveTarget(event.id, "webdav", { ...target, album: "" });
    sync.sendNow(event.id, "webdav");
    await sync.runLibrarySync();
    expect((await items(event.id))[0].lastError).toBe("The username or the password was refused (HTTP 401)");

    settings.saveWebdavSettings({ url: webdav.url, user: webdav.user, password: webdav.password, folder: "" });
    sync.sendNow(event.id, "webdav");
    await sync.runLibrarySync();
    expect((await items(event.id))[0].status).toBe("sent");
    expect(settings.movesDestination("webdav", { url: webdav.url, user: webdav.user, folder: "" })).toBe(false);
    expect(settings.movesDestination("webdav", { url: "https://other.example/dav/", user: webdav.user, folder: "" })).toBe(true);
    sync.forgetDestination("webdav");
    expect(await items(event.id)).toEqual([]);
  });
});

describe("library settings", () => {
  it("seals the secrets, never shows them, and keeps them for the same server only", async () => {
    env = await freshEnv(LOOPBACK);
    const settings = await import("@/lib/library/settings");
    const { readSetting } = await import("@/lib/settings");
    settings.saveImmichSettings({ url: "http://192.168.1.20:2283", apiKey: "immich-secret-key" });
    settings.saveWebdavSettings({ url: "https://cloud.example/dav/", user: "lea", password: "webdav-secret", folder: "Guestroll" });
    expect(readSetting("library:immich")).not.toContain("immich-secret-key");
    expect(readSetting("library:webdav")).not.toContain("webdav-secret");
    expect(JSON.stringify(settings.librarySettingsForForm())).not.toMatch(/secret/);
    expect(settings.librarySettingsForForm()).toEqual({
      immich: { url: "http://192.168.1.20:2283", hasApiKey: true },
      webdav: { url: "https://cloud.example/dav/", user: "lea", folder: "Guestroll", hasPassword: true },
    });
    expect(settings.getImmichSettings()!.apiKey).toBe("immich-secret-key");

    // Saving without the key keeps it; pointing it at another server asks for it again.
    expect(settings.needsSecret("immich", { url: "http://192.168.1.20:2283", apiKey: "" })).toBe(false);
    expect(settings.needsSecret("immich", { url: "https://evil.example", apiKey: "" })).toBe(true);
    expect(settings.needsSecret("webdav", { url: "https://cloud.example/dav/", user: "other", password: "" })).toBe(true);
    settings.saveImmichSettings({ url: "http://192.168.1.20:2283", apiKey: "" });
    expect(settings.getImmichSettings()!.apiKey).toBe("immich-secret-key");
    expect(settings.withSavedSecret("immich", { url: "https://evil.example", apiKey: "" }).apiKey).toBe("");
  });

  it("reaches the local network, never link-local or cloud metadata", async () => {
    env = await freshEnv(LOOPBACK);
    const { testImmich } = await import("@/lib/library/immich");
    await expect(testImmich({ url: "http://169.254.169.254", apiKey: "k" })).rejects.toThrow("link-local or reserved");
    await expect(testImmich({ url: "http://[fd00:ec2::254]", apiKey: "k" })).rejects.toThrow("link-local or reserved");
    const { testConnection } = await import("@/lib/cloud/webdav");
    await expect(testConnection({ url: "http://169.254.169.254/dav/", user: "a", password: "b", network: "lan" })).rejects.toThrow("link-local or reserved");
  });

  it("refuses the loopback unless LIBRARY_ALLOW_LOOPBACK, and the LAN with LIBRARY_ALLOW_LAN=false, names included", async () => {
    env = await freshEnv();
    immich = await startFakeImmich();
    const { testImmich } = await import("@/lib/library/immich");
    await expect(testImmich({ url: immich.url, apiKey: immich.apiKey })).rejects.toThrow("LIBRARY_ALLOW_LOOPBACK=true");
    // A name is checked on what it resolves to, when connecting.
    await expect(testImmich({ url: immich.url.replace("127.0.0.1", "localhost"), apiKey: immich.apiKey })).rejects.toThrow("LIBRARY_ALLOW_LOOPBACK=true");
    expect(immich.requests).toEqual([]);
    const sync = await import("@/lib/library/sync");
    const settings = await import("@/lib/library/settings");
    settings.saveImmichSettings({ url: immich.url, apiKey: immich.apiKey });
    const { event } = await eventWithPhotos("Party", 1);
    sync.saveTarget(event.id, "immich", target);
    sync.sendNow(event.id, "immich");
    await sync.runLibrarySync();
    expect((await items(event.id))[0].lastError).toContain("LIBRARY_ALLOW_LOOPBACK=true");
    expect(immich.uploads).toBe(0);

    env.cleanup();
    env = await freshEnv({ LIBRARY_ALLOW_LAN: "false", LIBRARY_ALLOW_LOOPBACK: "true" });
    const again = await import("@/lib/library/immich");
    await expect(again.testImmich({ url: "http://192.168.1.20:2283", apiKey: "k" })).rejects.toThrow("LIBRARY_ALLOW_LAN=false");
    await expect(again.testImmich({ url: immich.url, apiKey: immich.apiKey })).resolves.toMatchObject({ version: "3.4.2" });
  });

  it("follows no redirect, so none can lead to a refused address", async () => {
    env = await freshEnv(LOOPBACK);
    const { createServer } = await import("node:http");
    const hits: string[] = [];
    const redirector = createServer((req, res) => {
      hits.push(req.url!);
      res.writeHead(302, { Location: "http://169.254.169.254/latest/meta-data/" }).end();
    });
    await new Promise<void>((resolve) => redirector.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(redirector.address() as import("node:net").AddressInfo).port}`;
    try {
      const { testImmich } = await import("@/lib/library/immich");
      const { testConnection } = await import("@/lib/cloud/webdav");
      await expect(testImmich({ url, apiKey: "k" })).rejects.toThrow("This address redirects elsewhere (HTTP 302)");
      await expect(testConnection({ url: `${url}/dav/`, user: "a", password: "b", network: "lan" })).rejects.toThrow("redirects elsewhere (HTTP 302)");
      expect(hits).toEqual(["/api/server/version", "/dav/"]);
    } finally {
      redirector.close();
    }
  });

  it("the connection test never repeats what a server that isn't Immich answered", async () => {
    env = await freshEnv(LOOPBACK);
    const { createServer } = await import("node:http");
    const leak = "internal-admin-panel-token-1234";
    let versionAnswer: { status: number; body: string } = { status: 500, body: JSON.stringify({ message: leak }) };
    const other = createServer((req, res) => {
      if (req.url === "/api/server/version") return res.writeHead(versionAnswer.status, { "Content-Type": "application/json" }).end(versionAnswer.body);
      res.writeHead(500, { "Content-Type": "application/json" }).end(JSON.stringify({ message: leak }));
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(other.address() as import("node:net").AddressInfo).port}`;
    try {
      const { testImmich } = await import("@/lib/library/immich");
      const messageOf = (promise: Promise<unknown>) => promise.then(() => "", (error: Error) => error.message);
      expect(await messageOf(testImmich({ url, apiKey: "k" }))).toBe("This address answered HTTP 500: it isn't an Immich server");
      versionAnswer = { status: 200, body: `<html>${leak}</html>` };
      expect(await messageOf(testImmich({ url, apiKey: "k" }))).toBe("This address answered HTTP 200: it isn't an Immich server");
      // Answering the version like Immich isn't enough to have its other answers repeated by the test.
      versionAnswer = { status: 200, body: JSON.stringify({ major: 3, minor: 0, patch: 0 }) };
      expect(await messageOf(testImmich({ url, apiKey: "k" }))).toBe("Immich answered HTTP 500");
    } finally {
      other.close();
    }
  });
});
