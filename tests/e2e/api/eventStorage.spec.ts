import { randomBytes } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";
import sharp from "sharp";
import { admin, client, createEvent, voiceNote } from "../helpers";

/** About 300 KB of noise: a JPEG that stays large once the server re-encodes it. */
const heavyPhoto = () => sharp(randomBytes(600 * 600 * 3), { raw: { width: 600, height: 600, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();

async function send(api: APIRequestContext, slug: string) {
  return api.post(`/api/e/${slug}/photos`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await heavyPhoto() } } });
}

/** Sends photos until the event refuses one: the statuses, in order. */
async function fill(api: APIRequestContext, slug: string) {
  const statuses: number[] = [];
  for (let i = 0; i < 15; i++) {
    const res = await send(api, slug);
    statuses.push(res.status());
    if (res.status() !== 201) {
      expect((await res.json()).error).toBe("event_full");
      break;
    }
  }
  return statuses;
}

test.describe("event storage limit", () => {
  test("stops guest uploads once the event stores its limit", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { maxStorageMb: 1 });
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const statuses = await fill(guest, event.slug);
    expect(statuses.length).toBeGreaterThan(1);
    expect(statuses.at(-1)).toBe(403);
    expect(statuses.slice(0, -1).every((s) => s === 201)).toBe(true);

    // Another guest is stopped too: the limit is the event's, not the guest's.
    const other = await client(baseURL!);
    await other.post(`/api/e/${event.slug}/join`);
    expect((await send(other, event.slug)).status()).toBe(403);

    // Raising the limit opens uploads again.
    const raised = await host.patch(`/api/admin/events/${event.id}`, { data: { maxStorageMb: 100 } });
    expect((await raised.json()).event).toMatchObject({ maxStorageMb: 100 });
    expect((await send(other, event.slug)).status()).toBe(201);
  });

  test("no limit by default", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const created = await host.get(`/api/admin/events/${event.id}`);
    expect((await created.json()).event).toMatchObject({ maxStorageMb: 0 });
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    for (let i = 0; i < 5; i++) expect((await send(guest, event.slug)).status()).toBe(201);
  });

  test("a full event still takes written guestbook messages, not voice notes", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { maxStorageMb: 1, guestbookEnabled: true, guestbookVoice: true });
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    await fill(guest, event.slug);
    const voice = await guest.post(`/api/e/${event.slug}/messages`, {
      multipart: { audio: { name: "note.ogg", mimeType: "audio/ogg", buffer: voiceNote() }, seconds: "12" },
    });
    expect(voice.status()).toBe(403);
    expect((await voice.json()).error).toBe("event_full");
    const written = await guest.post(`/api/e/${event.slug}/messages`, { multipart: { text: "Congratulations!" } });
    expect(written.status()).toBe(201);
  });

  test("the limit is validated", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    for (const maxStorageMb of [-1, 1.5, 10_000_001, "1"]) {
      const res = await host.patch(`/api/admin/events/${event.id}`, { data: { maxStorageMb } });
      expect(res.status()).toBe(400);
    }
  });
});
