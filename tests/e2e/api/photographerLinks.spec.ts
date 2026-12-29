import { expect, test } from "@playwright/test";
import { admin, client, createEvent, distinctPhoto } from "../helpers";

const jpeg = async (name = "pro.jpg") => ({ photo: { name, mimeType: "image/jpeg", buffer: await distinctPhoto() } });

test.describe("photographer links", () => {
  test("a photographer sends photos without an account, credited, outside guest limits", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { uploadsOpen: false, maxPhotosPerGuest: 1 });
    const created = await host.post(`/api/admin/events/${event.id}/upload-links`, { data: { credit: "Studio Lumière", expiresInDays: 7 } });
    expect(created.status()).toBe(201);
    const { link } = await created.json();
    expect(link).toMatchObject({ credit: "Studio Lumière", holdForReview: false, active: true, photos: 0 });
    expect(link.token).toMatch(/^[a-z0-9]{32}$/);

    const photographer = await client(baseURL!);
    expect((await photographer.get(`/u/${link.token}`)).status()).toBe(200);
    for (let i = 0; i < 2; i++) {
      const res = await photographer.post(`/api/u/${link.token}/photos`, { multipart: await jpeg(`pro-${i}.jpg`) });
      expect(res.status()).toBe(201);
      expect(await res.json()).toEqual({ ok: true, pending: false });
    }
    const bad = await photographer.post(`/api/u/${link.token}/photos`, { multipart: { photo: { name: "x.txt", mimeType: "text/plain", buffer: Buffer.from("hello") } } });
    expect(bad.status()).toBe(415);

    const visible = (await (await host.get(`/api/admin/events/${event.id}/photos?status=visible`)).json()).photos;
    expect(visible).toHaveLength(2);
    expect(visible.every((p: { guestName: string }) => p.guestName === "Studio Lumière")).toBe(true);
    const { links } = await (await host.get(`/api/admin/events/${event.id}/upload-links`)).json();
    expect(links[0]).toMatchObject({ id: link.id, photos: 2 });
    expect(links[0].lastUsedAt).not.toBeNull();

    // The link only uploads: no gallery, no guest page, no admin with it.
    expect((await photographer.get(`/api/admin/events/${event.id}/photos`)).status()).toBe(401);
    expect((await photographer.get(`/g/${link.token}`)).status()).toBe(404);
  });

  test("with hold for review, photos wait as pending", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const { link } = await (await host.post(`/api/admin/events/${event.id}/upload-links`, { data: { credit: "Second shooter", holdForReview: true } })).json();
    const res = await (await client(baseURL!)).post(`/api/u/${link.token}/photos`, { multipart: await jpeg() });
    expect(res.status()).toBe(201);
    expect(await res.json()).toEqual({ ok: true, pending: true });
    expect((await (await host.get(`/api/admin/events/${event.id}/photos?status=pending`)).json()).photos).toHaveLength(1);
    expect((await (await host.get(`/api/admin/events/${event.id}/photos?status=visible`)).json()).photos).toHaveLength(0);
  });

  test("an event in pre-moderation holds the photographer's photos too", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { moderation: "pre" });
    const { link } = await (await host.post(`/api/admin/events/${event.id}/upload-links`, { data: { credit: "Studio" } })).json();
    const res = await (await client(baseURL!)).post(`/api/u/${link.token}/photos`, { multipart: await jpeg() });
    expect(res.status()).toBe(201);
    expect(await res.json()).toEqual({ ok: true, pending: true });
  });

  test("a revoked link, an unknown one and another organizer's event get nothing", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const { link } = await (await host.post(`/api/admin/events/${event.id}/upload-links`, { data: { credit: "Studio" } })).json();
    expect((await host.delete(`/api/admin/events/${event.id}/upload-links/${link.id}`)).status()).toBe(200);
    // Revoking twice: already gone.
    expect((await host.delete(`/api/admin/events/${event.id}/upload-links/${link.id}`)).status()).toBe(404);

    const photographer = await client(baseURL!);
    expect((await photographer.post(`/api/u/${link.token}/photos`, { multipart: await jpeg() })).status()).toBe(404);
    expect((await photographer.get(`/u/${link.token}`)).status()).toBe(404);
    expect((await photographer.post(`/api/u/${"a".repeat(32)}/photos`, { multipart: await jpeg() })).status()).toBe(404);
    expect((await photographer.post(`/api/u/not-a-token/photos`, { multipart: await jpeg() })).status()).toBe(404);
    expect((await (await host.get(`/api/admin/events/${event.id}/photos`)).json()).photos).toHaveLength(0);

    const { links } = await (await host.get(`/api/admin/events/${event.id}/upload-links`)).json();
    expect(links[0]).toMatchObject({ active: false });
    expect(links[0].revokedAt).not.toBeNull();
  });

  test("a link needs a credit, and guests can't create one", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const missing = await host.post(`/api/admin/events/${event.id}/upload-links`, { data: { credit: "  " } });
    expect(missing.status()).toBe(400);
    expect((await missing.json()).details).toMatchObject({ credit: "Required" });
    expect((await host.post(`/api/admin/events/${event.id}/upload-links`, { data: { credit: "X", expiresInDays: -1 } })).status()).toBe(400);
    const guest = await client(baseURL!);
    expect((await guest.post(`/api/admin/events/${event.id}/upload-links`, { data: { credit: "X" } })).status()).toBe(401);
    expect((await guest.get(`/api/admin/events/${event.id}/upload-links`)).status()).toBe(401);
  });
});
