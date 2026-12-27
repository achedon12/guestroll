import { createHash } from "node:crypto";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeGoogleDrive, type FakeGoogleDrive } from "../fakes/googleDrive";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
let drive: FakeGoogleDrive;

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "photos.example.test" }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set() {}, delete() {} }),
}));

const ORIGIN = "https://photos.example.test";
const CALLBACK = `${ORIGIN}/api/admin/cloud/google/callback`;

afterEach(async () => {
  // An export still going in the background finishes before its files are removed.
  await (globalThis as { guestrollCloudRun?: Promise<void> }).guestrollCloudRun;
  env?.cleanup();
  vi.unstubAllGlobals();
  vi.doUnmock("@/lib/auth/session");
  // Access tokens are kept in memory between exports: each test starts without.
  delete (globalThis as Record<string, unknown>).guestrollDriveTokens;
});

/** A fresh instance with the OAuth client set, Google answered by the fake. */
async function setup(extra: Record<string, string> = {}) {
  drive = fakeGoogleDrive();
  env = await freshEnv({ PUBLIC_URL: ORIGIN, GOOGLE_DRIVE_CLIENT_ID: drive.clientId, GOOGLE_DRIVE_CLIENT_SECRET: drive.clientSecret, ...extra });
  vi.stubGlobal("fetch", drive.fetch);
}

/** Connected as if through the consent page: a refresh token the fake knows, sealed in the settings. */
async function connected(options: { folder?: string; autoExport?: boolean } = {}) {
  const destination = await import("@/lib/cloud/destination");
  const token = drive.grant();
  destination.connectGoogleDrive(token, "lea@example.test");
  destination.saveGoogleDriveOptions({ folder: options.folder ?? "Guestroll", autoExport: options.autoExport ?? false });
  return token;
}

async function eventWithPhotos(name: string, count: number) {
  const events = await import("@/lib/events");
  const photos = await import("@/lib/photos");
  const { processPhoto } = await import("@/lib/images/process");
  const { writePhotoFiles } = await import("@/lib/storage/files");
  const event = events.updateEvent(events.createEvent({ name }).id, { eventDate: "2026-10-17" })!;
  for (let i = 0; i < count; i++) {
    const p = await processPhoto(await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 40 * i, g: 90, b: 120 } } }).jpeg().toBuffer());
    const id = crypto.randomUUID();
    await writePhotoFiles(event.id, id, p.files);
    photos.insertPhoto({ id, eventId: event.id, guestId: "g", guestName: "Camille", width: p.width, height: p.height, bytes: 1, status: "visible" });
  }
  return event;
}

async function originals(eventId: string) {
  const { storage } = await import("@/lib/storage");
  const { photoKey } = await import("@/lib/storage/files");
  const { listForArchive } = await import("@/lib/photos");
  return Promise.all(listForArchive(eventId, "visible").map(async (p) => (await storage().read(photoKey(eventId, p.id, "original")))!));
}

async function exported(eventId: string) {
  const { getDb } = await import("@/lib/db/client");
  const { cloudExports } = await import("@/lib/db/schema");
  const { eq } = await import("drizzle-orm");
  const { runExports, startExport } = await import("@/lib/cloud/export");
  const { id } = startExport(eventId, "visible");
  await runExports();
  return getDb().select().from(cloudExports).where(eq(cloudExports.id, id)).get()!;
}

describe("Google Drive: connecting", () => {
  it("asks for drive.file only, offline, with PKCE, and trades the code with the verifier", async () => {
    await setup();
    const google = await import("@/lib/cloud/googleDrive");
    const start = google.startAuthorization(CALLBACK);
    const params = new URL(start.url).searchParams;
    expect(new URL(start.url).origin).toBe("https://accounts.google.com");
    expect(params.get("scope")).toBe("https://www.googleapis.com/auth/drive.file");
    expect(params.get("access_type")).toBe("offline");
    expect(params.get("prompt")).toBe("consent");
    expect(params.get("redirect_uri")).toBe(CALLBACK);
    expect(params.get("state")).toBe(start.state);
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(params.get("code_challenge")).toBe(createHash("sha256").update(start.verifier).digest("base64url"));

    drive.state.challenge = params.get("code_challenge")!;
    // Another verifier (a code stolen on its way back) is refused by Google.
    await expect(google.exchangeCode("the-code", CALLBACK, "not-the-verifier")).rejects.toThrow("invalid_grant");
    const { refreshToken } = await google.exchangeCode("the-code", CALLBACK, start.verifier);
    expect(refreshToken).toMatch(/^rt-/);
  });

  it("refuses a consent that didn't grant Drive access", async () => {
    await setup();
    const google = await import("@/lib/cloud/googleDrive");
    const start = google.startAuthorization(CALLBACK);
    drive.state.challenge = new URL(start.url).searchParams.get("code_challenge")!;
    drive.state.scope = "openid";
    await expect(google.exchangeCode("the-code", CALLBACK, start.verifier)).rejects.toThrow("wasn't granted");
  });

  it("keeps the refresh token sealed, never in the form, and is off without the OAuth client", async () => {
    await setup();
    const token = await connected();
    const destination = await import("@/lib/cloud/destination");
    const { readSetting } = await import("@/lib/settings");
    expect(readSetting("cloud.google")).not.toContain(token);
    expect(destination.getGoogleDriveSettings()?.refreshToken).toBe(token);
    expect(JSON.stringify(destination.googleDriveForForm())).not.toContain(token);
    expect(destination.googleDriveForForm()).toEqual({ available: true, connected: true, email: "lea@example.test", folder: "Guestroll", autoExport: false });
    expect(destination.activeDestination()).toBe("google");

    vi.stubEnv("GOOGLE_DRIVE_CLIENT_SECRET", "");
    vi.resetModules();
    const again = await import("@/lib/cloud/destination");
    expect(again.googleDriveForForm().available).toBe(false);
    expect(again.activeDestination()).toBeNull();
  });

  it("disconnecting revokes the token at Google and falls back to the WebDAV server", async () => {
    await setup();
    const token = await connected();
    const destination = await import("@/lib/cloud/destination");
    const cloud = await import("@/lib/cloud/settings");
    cloud.saveCloudSettings({ url: "https://cloud.example.test/dav/", user: "lea", password: "pw", folder: "", autoExport: false });
    // WebDAV is set up, but Google Drive was picked last.
    expect(destination.activeDestination()).toBe("google");
    await destination.disconnectGoogleDrive();
    expect(drive.revoked).toEqual([token]);
    expect(destination.googleDriveForForm().connected).toBe(false);
    expect(destination.activeDestination()).toBe("webdav");
  });
});

describe("Google Drive: the routes", () => {
  /** The app with a fake admin session and Google Drive session (what the cookies would hold). */
  async function app() {
    await setup();
    const admin: Record<string, unknown> = { save: async () => {}, destroy: () => {} };
    const oauth: Record<string, unknown> = {
      save: async () => {},
      destroy() {
        for (const key of ["state", "verifier", "at", "accountId"]) delete oauth[key];
      },
    };
    vi.doMock("@/lib/auth/session", async (importOriginal) => ({ ...(await importOriginal<object>()), getAdminSession: async () => admin, getGoogleDriveSession: async () => oauth }));
    const accounts = await import("@/lib/accounts");
    const owner = accounts.createAccount({ username: "lea", name: "Léa", email: "lea@example.test", role: "owner", eventIds: [], passwordHash: "x" });
    const otherOwner = accounts.createAccount({ username: "max", name: "Max", email: "max@example.test", role: "owner", eventIds: [], passwordHash: "x" });
    const organizer = accounts.createAccount({ username: "tom", name: "Tom", email: "tom@example.test", role: "organizer", eventIds: [], passwordHash: "x" });
    const signInAs = (account: { id: string; sessionVersion: number }) => Object.assign(admin, { accountId: account.id, version: account.sessionVersion, authMethod: "password", authAt: Date.now() });
    const connect = (await import("@/app/api/admin/cloud/google/connect/route")).POST;
    const callback = (await import("@/app/api/admin/cloud/google/callback/route")).GET;
    const settings = await import("@/app/api/admin/cloud/google/route");
    const post = (url: string) => new Request(url, { method: "POST", headers: { origin: ORIGIN, host: "photos.example.test" } });
    const back = async (query: Record<string, string>) => (await callback(new Request(`${CALLBACK}?${new URLSearchParams(query)}`))).headers.get("location");
    return { owner, otherOwner, organizer, signInAs, connect, callback, settings, oauth, post, back };
  }

  it("lets an owner connect, from the browser that started, with its state", async () => {
    const { owner, signInAs, connect, oauth, post, back } = await app();
    signInAs(owner);
    const res = await connect(post(`${ORIGIN}/api/admin/cloud/google/connect`));
    expect(res.status).toBe(200);
    const { url } = (await res.json()) as { url: string };
    const params = new URL(url).searchParams;
    expect(oauth).toMatchObject({ state: params.get("state"), accountId: owner.id });
    drive.state.challenge = params.get("code_challenge")!;

    expect(await back({ state: params.get("state")!, code: "the-code" })).toBe(`${ORIGIN}/admin/settings/data?google=connected#cloud`);
    const destination = await import("@/lib/cloud/destination");
    expect(destination.googleDriveForForm()).toMatchObject({ connected: true, email: "lea@example.test" });
    expect(destination.activeDestination()).toBe("google");
    // Used once: the same answer again is refused.
    expect(await back({ state: params.get("state")!, code: "the-code" })).toContain("google=expired");
  });

  it("refuses another state, another owner, and reports a refusal on Google's page", async () => {
    const { owner, otherOwner, signInAs, connect, post, back } = await app();
    const destination = await import("@/lib/cloud/destination");
    const start = async () => new URL(((await (await connect(post(`${ORIGIN}/api/admin/cloud/google/connect`))).json()) as { url: string }).url).searchParams;

    signInAs(owner);
    let params = await start();
    drive.state.challenge = params.get("code_challenge")!;
    expect(await back({ state: "forged", code: "the-code" })).toContain("google=expired");

    params = await start();
    drive.state.challenge = params.get("code_challenge")!;
    signInAs(otherOwner);
    expect(await back({ state: params.get("state")!, code: "the-code" })).toContain("google=expired");

    signInAs(owner);
    params = await start();
    expect(await back({ state: params.get("state")!, error: "access_denied" })).toContain("google=denied");
    expect(destination.googleDriveForForm().connected).toBe(false);
  });

  it("is for owners only", async () => {
    const { organizer, signInAs, connect, settings, post, back } = await app();
    signInAs(organizer);
    expect((await connect(post(`${ORIGIN}/api/admin/cloud/google/connect`))).status).toBe(403);
    expect((await settings.GET(new Request(`${ORIGIN}/api/admin/cloud/google`))).status).toBe(403);
    expect((await settings.DELETE(new Request(`${ORIGIN}/api/admin/cloud/google`, { method: "DELETE", headers: { origin: ORIGIN, host: "photos.example.test" } }))).status).toBe(403);
    expect(await back({ state: "x", code: "the-code" })).toContain("google=expired");
  });
});

describe("Google Drive: sending albums", () => {
  it("sends the originals to My Drive/<folder>/<date name>/, named like the ZIP", async () => {
    await setup();
    await connected({ folder: "Guestroll/Albums" });
    const event = await eventWithPhotos("Julie & Thomas", 3);

    expect(await exported(event.id)).toMatchObject({ status: "done", done: 3, total: 3, error: null });
    const paths = drive.paths();
    expect(paths.slice(0, 3)).toEqual(["Guestroll", "Guestroll/Albums", "Guestroll/Albums/2026-10-17 Julie & Thomas"]);
    expect(paths.slice(3)).toHaveLength(3);
    expect(paths[3]).toMatch(/^Guestroll\/Albums\/2026-10-17 Julie & Thomas\/0001-camille-[0-9a-f]{8}\.jpg$/);
    // Byte for byte the stored originals.
    const sent = drive.uploaded().map((f) => f.content.toString("base64")).sort();
    expect(sent).toEqual((await originals(event.id)).map((b) => b.toString("base64")).sort());
    expect(drive.uploaded().every((f) => f.mimeType === "image/jpeg")).toBe(true);
  });

  it("sends again without duplicates: whole files are skipped, a partial one is updated in place", async () => {
    await setup();
    await connected();
    const event = await eventWithPhotos("Party", 3);
    await exported(event.id);
    const before = drive.paths();
    expect(drive.state.uploads).toBe(3);

    expect((await exported(event.id)).status).toBe("done");
    expect(drive.paths()).toEqual(before);
    expect(drive.state.uploads).toBe(3);

    // A file that arrived cut short (or was changed in the Drive) is sent again, same file.
    const damaged = drive.uploaded()[0];
    damaged.content = damaged.content.subarray(0, 10);
    expect((await exported(event.id)).status).toBe("done");
    expect(drive.paths()).toEqual(before);
    expect(drive.state.uploads).toBe(4);
    expect(drive.files.get(damaged.id)!.content.length).toBeGreaterThan(10);
    expect(drive.uploaded()).toHaveLength(3);
  });

  it("resumes an upload cut short from where Google stopped", async () => {
    await setup();
    await connected();
    const event = await eventWithPhotos("Party", 1);
    drive.state.breakUploads = 1;
    expect((await exported(event.id)).status).toBe("done");
    expect(drive.uploaded()[0].content.equals((await originals(event.id))[0])).toBe(true);
    // One session, resumed: no second file.
    expect(drive.state.uploads).toBe(1);
    expect(drive.state.requests.filter((r) => r.method === "PUT" && r.url.includes("upload_id"))).toHaveLength(3);
  });

  it("renews the access token as it expires, and waits out Google's rate limit", async () => {
    await setup();
    await connected();
    const event = await eventWithPhotos("Party", 2);
    // Tokens that live less than the five minutes kept in reserve: a new one for every call.
    drive.state.expiresIn = 60;
    drive.state.rateLimit = 1;
    expect((await exported(event.id)).status).toBe("done");
    expect(drive.state.refreshes).toBeGreaterThan(2);
    expect(drive.uploaded()).toHaveLength(2);
  });

  it("fails with a readable reason when the access was revoked from the Google account", async () => {
    await setup();
    const token = await connected();
    drive.revokeFromGoogle(token);
    const event = await eventWithPhotos("Party", 1);
    const job = await exported(event.id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("connect it again");
  });

  it("never sends a photo to an upload address off Google's API", async () => {
    await setup();
    await connected();
    drive.state.sessionHost = "https://evil.example.test";
    const event = await eventWithPhotos("Party", 1);
    const job = await exported(event.id);
    expect(job.status).toBe("failed");
    expect(job.error).toContain("unexpected upload address");
    expect(drive.state.requests.some((r) => new URL(r.url).host === "evil.example.test")).toBe(false);
  });

  it("sends the album on its own when the event ends, and saving WebDAV again picks WebDAV", async () => {
    await setup();
    await connected({ autoExport: true });
    const { endEvent } = await import("@/lib/mail/automation");
    const { listExports, runExports } = await import("@/lib/cloud/export");
    const events = await import("@/lib/events");
    const event = await eventWithPhotos("Party", 1);
    endEvent(events.getEventById(event.id)!);
    await runExports();
    expect(listExports(event.id)[0].status).toBe("done");
    expect(drive.uploaded()).toHaveLength(1);

    const destination = await import("@/lib/cloud/destination");
    const cloud = await import("@/lib/cloud/settings");
    cloud.saveCloudSettings({ url: "https://cloud.example.test/dav/", user: "lea", password: "pw", folder: "", autoExport: false });
    destination.setDestination("webdav");
    expect(destination.getDestination()).toMatchObject({ kind: "webdav", autoExport: false });
  });
});
