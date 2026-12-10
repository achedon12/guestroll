import fs from "node:fs";
import path from "node:path";
import { expect, request, test, type APIRequestContext } from "@playwright/test";
import sharp from "sharp";
import { startServer } from "../adminHelpers";
import { admin, ADMIN_EMAIL, ADMIN_PASSWORD, client, createEvent } from "../helpers";

// Public-domain official portraits (see tests/fixtures/faces/README.md).
const portrait = (name: string) => fs.readFileSync(path.join(__dirname, "../../fixtures/faces", `${name}.jpg`));

async function group(names: string[], width = 240): Promise<Buffer> {
  const tiles = await Promise.all(names.map((n) => sharp(portrait(n)).resize(width).toBuffer()));
  return sharp({ create: { width: names.length * (width + 20) + 40, height: Math.round(width * 1.5) + 80, channels: 3, background: "#556677" } })
    .composite(tiles.map((input, i) => ({ input, left: 20 + i * (width + 20), top: 40 })))
    .jpeg()
    .toBuffer();
}

async function upload(guest: APIRequestContext, slug: string, buffer: Buffer): Promise<string> {
  await guest.post(`/api/e/${slug}/join`);
  const res = await guest.post(`/api/e/${slug}/photos`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer } } });
  expect(res.status()).toBe(201);
  return (await res.json()).photo.id;
}

const search = (guest: APIRequestContext, slug: string, selfie: Buffer | null, consent: string | null = "yes") =>
  guest.post(`/api/e/${slug}/faces`, {
    multipart: {
      ...(consent === null ? {} : { consent }),
      ...(selfie ? { selfie: { name: "selfie.jpg", mimeType: "image/jpeg", buffer: selfie } } : {}),
    },
  });

test.describe("find my photos, instance off (the default)", () => {
  test("can't be turned on, and guests can't search", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during" });
    expect((await (await host.get(`/api/admin/events/${event.id}`)).json()).event.faceSearch).toBe(false);
    const on = await host.put(`/api/admin/events/${event.id}/faces`, { data: { enabled: true, acknowledged: true } });
    expect(on.status()).toBe(403);
    expect((await on.json()).error).toBe("face_search_off");
    // Not through the event form either.
    await host.patch(`/api/admin/events/${event.id}`, { data: { faceSearch: true } });
    expect((await (await host.get(`/api/admin/events/${event.id}`)).json()).event.faceSearch).toBe(false);

    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const res = await search(guest, event.slug, portrait("biden-2021"));
    expect(res.status()).toBe(403);
    expect((await res.json()).error).toBe("face_search_off");
  });
});

test.describe("find my photos, instance on", () => {
  let server: Awaited<ReturnType<typeof startServer>>;
  test.beforeAll(async () => {
    server = await startServer(8, { FACE_SEARCH: "true", FACE_SEARCH_KEEP_DAYS: "5" });
  });
  test.afterAll(() => server?.stop());

  const host = async () => {
    const api = await request.newContext({ baseURL: server.url, extraHTTPHeaders: { Origin: server.url } });
    expect((await api.post("/api/admin/login", { data: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } })).ok()).toBe(true);
    return api;
  };
  const indexed = async (api: APIRequestContext, eventId: string) => {
    await expect
      .poll(async () => {
        const { status } = await (await api.get(`/api/admin/events/${eventId}/faces`)).json();
        return status.photos > 0 && status.indexed === status.photos;
      }, { timeout: 30_000 })
      .toBe(true);
  };

  test("off per event until the hosts acknowledge; then finds the guest, only in what they may see", async () => {
    const api = await host();
    const event = await createEvent(api, { sharedAlbum: "during" });
    const alice = await client(server.url);
    const bob = await client(server.url);
    const pence = await upload(alice, event.slug, portrait("pence-2017"));
    // Photos carry whole seconds: the search is turned on in a later one.
    await new Promise((r) => setTimeout(r, 1100));

    // Off by default: guests are refused, nothing is analysed.
    await bob.post(`/api/e/${event.slug}/join`);
    expect((await search(bob, event.slug, portrait("biden-2021"))).status()).toBe(403);
    expect((await (await api.get(`/api/admin/events/${event.id}/faces`)).json()).status).toMatchObject({ available: true, enabled: false, indexing: false, photos: 0 });

    // Not without the acknowledgement.
    const bare = await api.put(`/api/admin/events/${event.id}/faces`, { data: { enabled: true } });
    expect(bare.status()).toBe(400);
    expect((await bare.json()).details).toEqual({ acknowledged: "required" });
    const on = await api.put(`/api/admin/events/${event.id}/faces`, { data: { enabled: true, acknowledged: true } });
    expect(on.status()).toBe(200);
    expect((await on.json()).status).toMatchObject({ enabled: true, indexing: true, earlier: 1, keepDays: 5 });

    const solo = await upload(alice, event.slug, portrait("biden-2013"));
    const both = await upload(bob, event.slug, await group(["harris-2017", "biden-2013"]));
    const hidden = await upload(alice, event.slug, await group(["biden-2013", "obama-2012"]));
    await indexed(api, event.id);
    // The photo sent before only once the hosts ask.
    expect((await api.post(`/api/admin/events/${event.id}/faces`, { data: { action: "index-existing" } })).status()).toBe(200);
    await indexed(api, event.id);
    await api.post(`/api/admin/events/${event.id}/photos`, { data: { action: "hide", ids: [hidden] } });

    // Consent, checked by the server too.
    for (const consent of [null, "no", "true", ""]) {
      const res = await search(bob, event.slug, portrait("biden-2021"), consent);
      expect(res.status(), String(consent)).toBe(400);
      expect((await res.json()).details).toEqual({ consent: "required" });
    }
    const res = await search(bob, event.slug, portrait("biden-2021"));
    expect(res.status()).toBe(200);
    expect(res.headers()["cache-control"]).toContain("no-store");
    const found = (await res.json()).photos as { id: string; status: string }[];
    expect(new Set(found.map((p) => p.id))).toEqual(new Set([solo, both]));
    expect(found.every((p) => p.status === "visible")).toBe(true);
    // A photo as the album shows it: nothing about faces or how close they were.
    expect(Object.keys(found[0]).sort()).toEqual(["challengeId", "createdAt", "guestName", "height", "id", "mine", "reacted", "reactions", "status", "width"]);

    const harris = (await (await search(alice, event.slug, portrait("harris-2021"))).json()).photos as { id: string }[];
    expect(harris.map((p) => p.id)).toEqual([both]);
    const pences = (await (await search(alice, event.slug, portrait("pence-2017"))).json()).photos as { id: string }[];
    expect(pences.map((p) => p.id)).toEqual([pence]);

    // Pictures that aren't one face.
    const blank = await sharp({ create: { width: 600, height: 800, channels: 3, background: "#c8b49a" } }).jpeg().toBuffer();
    expect((await (await search(alice, event.slug, blank)).json()).error).toBe("no_face");
    expect((await (await search(alice, event.slug, await group(["biden-2021", "harris-2021"], 320))).json()).error).toBe("several_faces");
    expect((await search(alice, event.slug, Buffer.from("not an image"))).status()).toBe(415);

    // Strangers, other sites, the hosts' own session: no.
    const stranger = await client(server.url);
    expect((await search(stranger, event.slug, portrait("biden-2021"))).status()).toBe(403);
    const noOrigin = await request.newContext({ baseURL: server.url, storageState: await bob.storageState() });
    expect((await search(noOrigin, event.slug, portrait("biden-2021"))).status()).toBe(403);
    expect((await search(api, event.slug, portrait("biden-2021"))).status()).toBe(403);

    // Turned off: every print goes, guests are refused.
    const off = await api.put(`/api/admin/events/${event.id}/faces`, { data: { enabled: false } });
    expect((await off.json()).status).toMatchObject({ enabled: false, indexing: false, faces: 0 });
    expect((await search(bob, event.slug, portrait("biden-2021"))).status()).toBe(403);
  });

  test("a private album analyses nothing; searches are rate limited", async () => {
    const api = await host();
    const event = await createEvent(api, { sharedAlbum: "off" });
    await api.put(`/api/admin/events/${event.id}/faces`, { data: { enabled: true, acknowledged: true } });
    const guest = await client(server.url);
    await upload(guest, event.slug, portrait("biden-2013"));
    const status = (await (await api.get(`/api/admin/events/${event.id}/faces`)).json()).status;
    expect(status).toMatchObject({ enabled: true, indexing: false, privateAlbum: true, faces: 0 });
    expect((await search(guest, event.slug, portrait("biden-2021"))).status()).toBe(403);

    const shared = await createEvent(api, { sharedAlbum: "during" });
    await api.put(`/api/admin/events/${shared.id}/faces`, { data: { enabled: true, acknowledged: true } });
    const eager = await client(server.url);
    await eager.post(`/api/e/${shared.slug}/join`);
    const blank = await sharp({ create: { width: 300, height: 400, channels: 3, background: "#808080" } }).jpeg().toBuffer();
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await search(eager, shared.slug, blank)).status());
    expect(codes.slice(0, 5)).toEqual([422, 422, 422, 422, 422]);
    expect(codes[5]).toBe(429);
  });
});
