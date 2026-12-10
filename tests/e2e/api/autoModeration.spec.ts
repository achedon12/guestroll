import { expect, test } from "@playwright/test";
import { admin, client, createEvent, joinAndUpload } from "../helpers";
import { blurredScene, scene, sceneCopy } from "../scenes";

test.describe("automatic moderation", () => {
  test.describe.configure({ timeout: 90_000 });

  test("sets flagged photos aside, tells the hosts why, and never the guests", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { autoModeration: { blurry: "hold", duplicate: "flag" } });
    const guest = await client(baseURL!);
    const [sharp] = await joinAndUpload(guest, event.slug, 1, () => scene(0));
    const [copy] = await joinAndUpload(guest, event.slug, 1, () => sceneCopy(0));
    const [soft] = await joinAndUpload(guest, event.slug, 1, () => blurredScene(5));

    // The guest's own list: the blurry one waits, and no photo carries a flag.
    const own = await (await guest.get(`/api/e/${event.slug}/photos`)).json();
    const status = Object.fromEntries(own.photos.map((p: { id: string; status: string }) => [p.id, p.status]));
    expect(status).toEqual({ [sharp]: "visible", [copy]: "visible", [soft]: "pending" });
    expect(JSON.stringify(own)).not.toMatch(/review|flags|nudity|held/);

    const page = await (await host.get(`/api/admin/events/${event.id}/photos?review=1`)).json();
    expect(page.counts.toReview).toBe(3);
    expect(page.reasons).toMatchObject({ blurry: 1, duplicate: 2, nudity: 0 });
    const flagged = Object.fromEntries(page.photos.map((p: { id: string; review: { flags: { reason: string }[]; held: boolean } }) => [p.id, p.review]));
    expect(flagged[soft].held).toBe(true);
    expect(flagged[soft].flags.map((f: { reason: string }) => f.reason)).toContain("blurry");
    expect(flagged[copy].flags[0].reason).toBe("duplicate");
    const byReason = await (await host.get(`/api/admin/events/${event.id}/photos?review=1&reason=duplicate`)).json();
    expect(byReason.photos.map((p: { id: string }) => p.id).sort()).toEqual([sharp, copy].sort());
    expect((await host.get(`/api/admin/events/${event.id}/photos?review=1&reason=faces`)).status()).toBe(400);

    // Keep the best of the pair: one stays, the other is hidden, none deleted.
    const best = await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "keepBest", ids: [copy] } });
    expect(await best.json()).toMatchObject({ kept: 1, hidden: 1 });
    // Keep the blurry one: shown to its guest's album as an approval would.
    expect(await (await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "keep", ids: [soft] } })).json()).toMatchObject({ changed: 1 });
    const after = await (await host.get(`/api/admin/events/${event.id}/photos?review=1`)).json();
    expect(after.counts.toReview).toBe(0);
    expect(after.counts.hidden).toBe(1);
    expect(after.counts.all).toBe(3);
    const mine = await (await guest.get(`/api/e/${event.slug}/photos`)).json();
    expect(mine.photos.find((p: { id: string }) => p.id === soft).status).toBe("visible");
  });

  test("checks nudity in the background with the model shipped in the build", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { autoModeration: { nudity: "hold" } });
    const created = await (await host.get(`/api/admin/events/${event.id}`)).json();
    expect(created.event.autoModeration.nudity).toBe("hold");
    expect(created.event.nudityCheck).toBe(true);

    const guest = await client(baseURL!);
    const [id] = await joinAndUpload(guest, event.slug, 1, () => scene(2));
    // Set aside until checked, then let through: the photo is a plain scene.
    const statusOf = async () => (await (await guest.get(`/api/e/${event.slug}/photos`)).json()).photos[0].status;
    expect(["pending", "visible"]).toContain(await statusOf());
    await expect.poll(statusOf, { timeout: 30_000 }).toBe("visible");
    const status = await (await host.get(`/api/admin/events/${event.id}/review`)).json();
    expect(status).toMatchObject({ waiting: 0, unchecked: 0, nudity: true });
    expect(id).toBeTruthy();
  });

  test("analyses the photos sent before the check was on", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const guest = await client(baseURL!);
    await joinAndUpload(guest, event.slug, 2, () => scene(Math.floor(Math.random() * 6)));
    expect((await host.patch(`/api/admin/events/${event.id}`, { data: { autoModeration: { nudity: "flag" } } })).status()).toBe(200);
    expect(await (await host.get(`/api/admin/events/${event.id}/review`)).json()).toMatchObject({ unchecked: 2 });
    const started = await host.post(`/api/admin/events/${event.id}/review`);
    expect(started.status()).toBe(202);
    await expect.poll(async () => (await (await host.get(`/api/admin/events/${event.id}/review`)).json()).waiting, { timeout: 30_000 }).toBe(0);
    expect(await (await host.get(`/api/admin/events/${event.id}/review`)).json()).toMatchObject({ unchecked: 0 });
    // Not the hosts of this event: nothing.
    const stranger = await client(baseURL!);
    expect([401, 403]).toContain((await stranger.post(`/api/admin/events/${event.id}/review`)).status());
  });

  test("refuses a setting it doesn't know", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const res = await host.patch(`/api/admin/events/${event.id}`, { data: { autoModeration: { nudity: "delete" } } });
    expect(res.status()).toBe(400);
  });
});
