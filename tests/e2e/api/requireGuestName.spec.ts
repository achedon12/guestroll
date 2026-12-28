import fs from "node:fs";
import path from "node:path";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { admin, client, createEvent, photo } from "../helpers";

const fixture = (name: string) => fs.readFileSync(path.join(__dirname, "../../fixtures", name));

const sendPhoto = async (api: APIRequestContext, slug: string) =>
  api.post(`/api/e/${slug}/photos`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() } } });

const sendVideo = async (api: APIRequestContext, slug: string) => {
  const poster = await photo();
  return api.post(`/api/e/${slug}/photos`, {
    headers: { "Content-Type": "application/vnd.guestroll.video", "X-Poster-Bytes": String(poster.length) },
    data: Buffer.concat([poster, fixture("clip.webm")]),
  });
};

const leaveMessage = (api: APIRequestContext, slug: string) => api.post(`/api/e/${slug}/messages`, { multipart: { text: "Congratulations!" } });

test.describe("require guest name", () => {
  test("is off by default: an anonymous guest still shares", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { guestbookEnabled: true });
    const settings = (await (await host.get(`/api/admin/events/${event.id}`)).json()).event;
    expect(settings.requireGuestName).toBe(false);
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    expect((await sendPhoto(guest, event.slug)).status()).toBe(201);
    expect((await leaveMessage(guest, event.slug)).status()).toBe(201);
  });

  test("refuses photos, videos and messages without a name, then signs them all", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { requireGuestName: true, allowVideos: true, guestbookEnabled: true });
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);

    for (const res of [await sendPhoto(guest, event.slug), await sendVideo(guest, event.slug), await leaveMessage(guest, event.slug)]) {
      expect(res.status()).toBe(403);
      expect((await res.json()).error).toBe("name_required");
    }
    // A blank name doesn't count.
    expect((await guest.post(`/api/e/${event.slug}/guest`, { data: { name: "   " } })).status()).toBe(400);
    expect((await sendPhoto(guest, event.slug)).status()).toBe(403);
    expect((await host.get(`/api/admin/events/${event.id}/photos`).then((r) => r.json())).photos).toEqual([]);

    expect((await guest.post(`/api/e/${event.slug}/guest`, { data: { name: "Léa" } })).ok()).toBe(true);
    expect((await sendPhoto(guest, event.slug)).status()).toBe(201);
    expect((await sendVideo(guest, event.slug)).status()).toBe(201);
    expect((await leaveMessage(guest, event.slug)).status()).toBe(201);
    const photos = (await (await host.get(`/api/admin/events/${event.id}/photos`)).json()).photos as { guestName: string | null }[];
    expect(photos).toHaveLength(2);
    expect(photos.map((p) => p.guestName)).toEqual(["Léa", "Léa"]);
    const messages = (await (await host.get(`/api/admin/events/${event.id}/messages`)).json()).messages as { guestName: string | null }[];
    expect(messages.map((m) => m.guestName)).toEqual(["Léa"]);
  });

  test("applies only while names are asked, and can be turned off again", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { requireGuestName: true, askGuestName: false });
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    expect((await sendPhoto(guest, event.slug)).status()).toBe(201);

    expect((await host.patch(`/api/admin/events/${event.id}`, { data: { askGuestName: true } })).ok()).toBe(true);
    const refused = await sendPhoto(guest, event.slug);
    expect(refused.status()).toBe(403);
    expect((await refused.json()).error).toBe("name_required");

    const patched = await host.patch(`/api/admin/events/${event.id}`, { data: { requireGuestName: false } });
    expect((await patched.json()).event.requireGuestName).toBe(false);
    expect((await sendPhoto(guest, event.slug)).status()).toBe(201);
  });

  test("leaves the photo booth unsigned", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { requireGuestName: true });
    const { boothKey } = await (await host.post(`/api/admin/events/${event.id}/booth`)).json();
    const booth = await client(baseURL!);
    expect((await booth.post(`/api/e/${event.slug}/booth`, { data: { key: boothKey } })).status()).toBe(200);
    expect((await sendPhoto(booth, event.slug)).status()).toBe(201);
  });

  test("is copied with the event's other settings", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { requireGuestName: true });
    const copy = (await (await host.post(`/api/admin/events/${event.id}/duplicate`, { data: { name: "Copy" } })).json()).event;
    expect(copy.requireGuestName).toBe(true);
  });
});
