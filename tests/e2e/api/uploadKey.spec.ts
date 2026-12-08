import fs from "node:fs";
import path from "node:path";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { admin, client, createEvent, photo } from "../helpers";

// What a phone does when it never heard back: send the same capture again, with the same key.
const newKey = () => crypto.randomUUID();

function upload(api: APIRequestContext, slug: string, key: string | null, file?: Buffer, query = "") {
  return (async () =>
    api.post(`/api/e/${slug}/photos${query}`, {
      headers: key === null ? {} : { "Idempotency-Key": key },
      multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: file ?? (await photo()) } },
    }))();
}

/** Sends until the server takes it: a resend racing the first one is told to wait (429), like the phone is. */
async function uploadUntilAnswered(api: APIRequestContext, slug: string, key: string, file: Buffer) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const res = await upload(api, slug, key, file);
    if (res.status() !== 429) return res;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("still rate limited");
}

async function albumOf(host: APIRequestContext, eventId: string) {
  const body = await (await host.get(`/api/admin/events/${eventId}/photos`)).json();
  return body.photos as { id: string }[];
}

async function uploadsCounted(host: APIRequestContext, eventId: string) {
  const stats = await (await host.get(`/api/admin/stats?eventId=${eventId}`)).json();
  return {
    photos: stats.totals.photos as number,
    uploads: (stats.series as { uploads: number }[]).reduce((n, p) => n + p.uploads, 0),
  };
}

test.describe("an upload sent again with its key", () => {
  test("is stored once: the resend gets the same photo back, and nothing is counted twice", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const key = newKey();
    const file = await photo();

    const first = await upload(guest, event.slug, key, file);
    expect(first.status()).toBe(201);
    expect(first.headers()["idempotent-replayed"]).toBeUndefined();
    const again = await upload(guest, event.slug, key, file);
    expect(again.status()).toBe(200);
    expect(again.headers()["idempotent-replayed"]).toBe("true");
    const [a, b] = [(await first.json()).photo, (await again.json()).photo];
    expect(b).toEqual(a);

    expect((await albumOf(host, event.id)).map((p) => p.id)).toEqual([a.id]);
    expect((await (await guest.get(`/api/e/${event.slug}/photos`)).json()).photos).toHaveLength(1);
    expect(await uploadsCounted(host, event.id)).toEqual({ photos: 1, uploads: 1 });
  });

  test("five at once with the same key leave one photo, and all get its id", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const key = newKey();
    const file = await photo();

    const answers = await Promise.all(Array.from({ length: 5 }, () => uploadUntilAnswered(guest, event.slug, key, file)));
    const statuses = answers.map((r) => r.status()).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 201]);
    const ids = new Set(await Promise.all(answers.map(async (r) => (await r.json()).photo.id)));
    expect(ids.size).toBe(1);
    expect(await albumOf(host, event.id)).toHaveLength(1);
    expect(await uploadsCounted(host, event.id)).toEqual({ photos: 1, uploads: 1 });
  });

  test("different keys are different photos, and uploads without a key work as before", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const file = await photo();

    expect((await upload(guest, event.slug, newKey(), file)).status()).toBe(201);
    expect((await upload(guest, event.slug, newKey(), file)).status()).toBe(201);
    // No key: every request is a new photo, the same bytes included (older pages, scripts).
    expect((await upload(guest, event.slug, null, file)).status()).toBe(201);
    expect((await upload(guest, event.slug, null, file)).status()).toBe(201);
    expect(await albumOf(host, event.id)).toHaveLength(4);
  });

  test("another guest's key is theirs: the same key neither leaks nor blocks a photo", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const other = await createEvent(host);
    const alice = await client(baseURL!);
    const bob = await client(baseURL!);
    for (const g of [alice, bob]) await g.post(`/api/e/${event.slug}/join`);
    await alice.post(`/api/e/${other.slug}/join`);
    const key = newKey();

    const aliceRes = await upload(alice, event.slug, key);
    const bobRes = await upload(bob, event.slug, key);
    expect(aliceRes.status()).toBe(201);
    expect(bobRes.status()).toBe(201);
    const [alicePhoto, bobPhoto] = [(await aliceRes.json()).photo, (await bobRes.json()).photo];
    expect(bobPhoto.id).not.toBe(alicePhoto.id);
    expect(bobPhoto.mine).toBe(true);
    // Bob still can't see Alice's photo.
    expect((await bob.get(`/api/media/${alicePhoto.id}?v=thumb`)).status()).toBe(404);

    // The same key at another event is another photo too.
    expect((await upload(alice, other.slug, key)).status()).toBe(201);
    expect(await albumOf(host, event.id)).toHaveLength(2);
    expect(await albumOf(host, other.id)).toHaveLength(1);
  });

  test("a resend isn't refused by the quota the first send used up", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { maxPhotosPerGuest: 1 });
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const key = newKey();

    expect((await upload(guest, event.slug, key)).status()).toBe(201);
    expect((await upload(guest, event.slug, key)).status()).toBe(200);
    // A new photo is over the quota, as before.
    const next = await upload(guest, event.slug, newKey());
    expect(next.status()).toBe(403);
    expect((await next.json()).error).toBe("quota_reached");
  });

  test("a resend still gets its photo once uploads closed, but a new photo doesn't", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const key = newKey();
    expect((await upload(guest, event.slug, key)).status()).toBe(201);
    expect((await host.patch(`/api/admin/events/${event.id}`, { data: { uploadsOpen: false } })).status()).toBe(200);
    expect((await upload(guest, event.slug, key)).status()).toBe(200);
    expect((await upload(guest, event.slug, newKey())).status()).toBe(403);
  });

  test("a malformed key is refused, and stores nothing", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    for (const bad of ["short", "x".repeat(65), "../../../../etc/passwd", "' OR '1'='1' -- comment", "has spaces in the key"]) {
      const res = await upload(guest, event.slug, bad);
      expect(res.status()).toBe(400);
      expect(await res.json()).toEqual({ error: "bad_request", details: { idempotencyKey: "invalid" } });
    }
    expect(await albumOf(host, event.id)).toHaveLength(0);
  });

  test("a video sent again with its key is stored once", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { allowVideos: true });
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const key = newKey();
    const poster = await photo();
    const clip = fs.readFileSync(path.join(__dirname, "../../fixtures/clip.webm"));
    const send = () =>
      guest.post(`/api/e/${event.slug}/photos`, {
        headers: { "Content-Type": "application/vnd.guestroll.video", "X-Poster-Bytes": String(poster.length), "Idempotency-Key": key },
        data: Buffer.concat([poster, clip]),
      });

    const first = await send();
    expect(first.status()).toBe(201);
    const again = await send();
    expect(again.status()).toBe(200);
    expect((await again.json()).photo).toEqual((await first.json()).photo);
    expect(await albumOf(host, event.id)).toHaveLength(1);
  });

  test("the photo booth's resend is stored once too", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { maxPhotosPerGuest: 1 });
    const { boothKey } = await (await host.post(`/api/admin/events/${event.id}/booth`)).json();
    const booth = await client(baseURL!);
    expect((await booth.post(`/api/e/${event.slug}/booth`, { data: { key: boothKey } })).status()).toBe(200);
    const key = newKey();
    const file = await photo();
    expect((await upload(booth, event.slug, key, file)).status()).toBe(201);
    expect((await upload(booth, event.slug, key, file)).status()).toBe(200);
    // Still no per-guest limit for the booth: a new shot is a new photo.
    expect((await upload(booth, event.slug, newKey(), file)).status()).toBe(201);
    expect(await albumOf(host, event.id)).toHaveLength(2);
  });
});
