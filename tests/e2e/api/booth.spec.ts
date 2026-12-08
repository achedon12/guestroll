import { expect, test } from "@playwright/test";
import { admin, client, createEvent, photo } from "../helpers";

const upload = async (api: Awaited<ReturnType<typeof client>>, slug: string) =>
  (await api.post(`/api/e/${slug}/photos`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() } } })).status();

test.describe("photo booth", () => {
  test("only its current link sets a device up, and the booth has no per-guest limit", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { maxPhotosPerGuest: 1, accessCode: "secret-code-1" });
    const booth = await client(baseURL!);
    // Off: no key works.
    expect((await booth.post(`/api/e/${event.slug}/booth`, { data: { key: "x".repeat(24) } })).status()).toBe(403);

    const { boothKey } = await (await host.post(`/api/admin/events/${event.id}/booth`)).json();
    expect(boothKey).toMatch(/^[a-z0-9]{24}$/);
    // One character off: changed to a different one, whatever the key ends with.
    const wrongKey = boothKey.slice(0, -1) + (boothKey.endsWith("x") ? "y" : "x");
    expect((await booth.post(`/api/e/${event.slug}/booth`, { data: { key: wrongKey } })).status()).toBe(403);
    // The booth link opens a locked event without its access code.
    expect((await booth.post(`/api/e/${event.slug}/booth`, { data: { key: boothKey } })).status()).toBe(200);
    for (let i = 0; i < 3; i++) expect(await upload(booth, event.slug)).toBe(201);

    // A new link: the old booth is a plain guest again, quota included.
    const renewed = (await (await host.post(`/api/admin/events/${event.id}/booth`)).json()).boothKey;
    expect(renewed).not.toBe(boothKey);
    expect(await upload(booth, event.slug)).toBe(403);
    expect((await booth.get(`/e/${event.slug}/booth?key=${boothKey}`)).status()).toBe(200);
    expect(await (await booth.get(`/e/${event.slug}/booth?key=${boothKey}`)).text()).toContain("turned off or was replaced");

    // Off again, and a duplicated event never inherits the key.
    const copy = (await (await host.post(`/api/admin/events/${event.id}/duplicate`, { data: { name: "Copy" } })).json()).event;
    expect(copy.boothKey).toBeNull();
    expect((await host.delete(`/api/admin/events/${event.id}/booth`)).status()).toBe(200);
    expect((await booth.post(`/api/e/${event.slug}/booth`, { data: { key: renewed } })).status()).toBe(403);
  });

  test("a device keeps its 5 most recent booths, and an older one comes back when its link is opened", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const device = await client(baseURL!);
    const events = [];
    for (let i = 0; i < 6; i++) {
      const event = await createEvent(host, { maxPhotosPerGuest: 1 });
      const { boothKey } = await (await host.post(`/api/admin/events/${event.id}/booth`)).json();
      expect((await device.post(`/api/e/${event.slug}/booth`, { data: { key: boothKey } })).status()).toBe(200);
      events.push({ ...event, boothKey: boothKey as string });
    }
    // The newest are still booths: no per-guest limit.
    for (let i = 0; i < 2; i++) expect(await upload(device, events[5].slug)).toBe(201);
    // The oldest fell out of the cookie: a plain guest there, quota included…
    const [first] = events;
    expect(await upload(device, first.slug)).toBe(201);
    expect(await upload(device, first.slug)).toBe(403);
    // …until its booth link is opened again: the booth page sends its key on load.
    expect((await device.post(`/api/e/${first.slug}/booth`, { data: { key: first.boothKey } })).status()).toBe(200);
    expect(await upload(device, first.slug)).toBe(201);
  });
});
