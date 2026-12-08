import { expect, request, test, type APIRequestContext } from "@playwright/test";
import { admin, client, createEvent, joinAndUpload } from "../helpers";

type Photo = { id: string; reactions?: number; reacted?: boolean };

test.describe("guest hearts", () => {
  test("one heart per guest, counts for everyone, own state for each, never who", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during" });
    const alice = await client(baseURL!);
    const bob = await client(baseURL!);
    const carol = await client(baseURL!);
    const [photo] = await joinAndUpload(alice, event.slug, 1);
    await bob.post(`/api/e/${event.slug}/join`);
    await carol.post(`/api/e/${event.slug}/join`);
    const heart = (who: APIRequestContext, method: "put" | "delete", id = photo) => who[method](`/api/e/${event.slug}/photos/${id}/reaction`);
    const album = async (who: APIRequestContext) => ((await (await who.get(`/api/e/${event.slug}/photos?scope=all`)).json()).photos as Photo[]).find((p) => p.id === photo)!;

    const first = await heart(bob, "put");
    expect(first.status()).toBe(200);
    expect(await first.json()).toEqual({ reacted: true, reactions: 1 });
    // The double tap: still one.
    expect(await (await heart(bob, "put")).json()).toEqual({ reacted: true, reactions: 1 });
    expect(await (await heart(carol, "put")).json()).toEqual({ reacted: true, reactions: 2 });

    expect(await album(bob)).toMatchObject({ reactions: 2, reacted: true });
    expect(await album(carol)).toMatchObject({ reactions: 2, reacted: true });
    // Alice's own photo, in her own list too: the count, and that she didn't put one.
    expect(await album(alice)).toMatchObject({ reactions: 2, reacted: false });
    const mine = (await (await alice.get(`/api/e/${event.slug}/photos`)).json()).photos as Photo[];
    expect(mine[0]).toMatchObject({ reactions: 2, reacted: false });
    // A count and this guest's own state: nothing says who.
    expect(Object.keys(await album(bob)).sort()).toEqual(["challengeId", "createdAt", "guestName", "height", "id", "mine", "reacted", "reactions", "status", "width"]);

    // Many at once from the same guest: the unique index keeps one.
    const dave = await client(baseURL!);
    await dave.post(`/api/e/${event.slug}/join`);
    const burst = await Promise.all(Array.from({ length: 8 }, () => heart(dave, "put")));
    expect(burst.every((r) => r.status() === 200)).toBe(true);
    expect((await album(dave)).reactions).toBe(3);

    expect(await (await heart(bob, "delete")).json()).toEqual({ reacted: false, reactions: 2 });
    expect(await (await heart(bob, "delete")).json()).toEqual({ reacted: false, reactions: 2 });
    expect(await album(bob)).toMatchObject({ reactions: 2, reacted: false });
  });

  test("is refused on pending, hidden and other events' photos, to strangers, links and admins", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during", moderation: "pre" });
    const other = await createEvent(host, { sharedAlbum: "during" });
    const alice = await client(baseURL!);
    const bob = await client(baseURL!);
    const [visible, pending, hidden] = await joinAndUpload(alice, event.slug, 3);
    await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "approve", ids: [visible, hidden] } });
    await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "hide", ids: [hidden] } });
    const [elsewhere] = await joinAndUpload(alice, other.slug, 1);
    await bob.post(`/api/e/${event.slug}/join`);
    const put = (who: APIRequestContext, id: string, slug = event.slug) => who.put(`/api/e/${slug}/photos/${id}/reaction`);

    expect((await put(bob, visible)).status()).toBe(200);
    for (const id of [pending, hidden, elsewhere, "nope"]) {
      const res = await put(bob, id);
      expect(res.status(), id).toBe(404);
      expect((await res.json()).error).toBe("not_found");
    }
    // Bob never joined the other event.
    expect((await put(bob, elsewhere, other.slug)).status()).toBe(403);

    // Not from another site.
    const noOrigin = await request.newContext({ baseURL, storageState: await bob.storageState() });
    expect((await noOrigin.put(`/api/e/${event.slug}/photos/${visible}/reaction`)).status()).toBe(403);
    // A stranger who never opened the event page.
    expect((await put(await client(baseURL!), visible)).status()).toBe(403);
    // The hosts have favorites: their session is not a guest's.
    expect((await put(host, visible)).status()).toBe(403);

    // A gallery link is read-only.
    const share = await (await host.post(`/api/admin/events/${event.id}/shares`, { data: { password: "family-password" } })).json();
    const visitor = await client(baseURL!);
    expect((await visitor.post(`/api/g/${share.share.token}/unlock`, { data: { password: "family-password" } })).status()).toBe(200);
    expect((await (await visitor.get(`/api/g/${share.share.token}/photos`)).json()).photos[0].reactions).toBeUndefined();
    expect((await put(visitor, visible)).status()).toBe(403);
  });

  test("follow the setting and the shared album, and outlive closed uploads", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during" });
    const alice = await client(baseURL!);
    const bob = await client(baseURL!);
    const [photo] = await joinAndUpload(alice, event.slug, 1);
    await bob.post(`/api/e/${event.slug}/join`);
    const put = () => bob.put(`/api/e/${event.slug}/photos/${photo}/reaction`);
    const listed = async () => ((await (await bob.get(`/api/e/${event.slug}/photos?scope=all`)).json()).photos as Photo[])[0];

    expect((await put()).status()).toBe(200);
    await host.patch(`/api/admin/events/${event.id}`, { data: { uploadsOpen: false } });
    expect((await put()).status()).toBe(200);

    await host.patch(`/api/admin/events/${event.id}`, { data: { guestReactions: false } });
    const off = await put();
    expect(off.status()).toBe(403);
    expect((await off.json()).error).toBe("reactions_off");
    expect((await bob.delete(`/api/e/${event.slug}/photos/${photo}/reaction`)).status()).toBe(403);
    expect(await listed()).not.toHaveProperty("reactions");

    await host.patch(`/api/admin/events/${event.id}`, { data: { guestReactions: true, sharedAlbum: "off" } });
    expect((await put()).status()).toBe(403);
    await host.patch(`/api/admin/events/${event.id}`, { data: { sharedAlbum: "during" } });
    expect(await listed()).toMatchObject({ reactions: 1, reacted: true });
  });

  test("hosts see the counts, the most loved first, and the event's stats", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { sharedAlbum: "during" });
    const alice = await client(baseURL!);
    const [quiet, loved, liked] = await joinAndUpload(alice, event.slug, 3);
    const fans = await Promise.all(Array.from({ length: 3 }, () => client(baseURL!)));
    for (const [i, fan] of fans.entries()) {
      await fan.post(`/api/e/${event.slug}/join`);
      await fan.put(`/api/e/${event.slug}/photos/${loved}/reaction`);
      if (i === 0) await fan.put(`/api/e/${event.slug}/photos/${liked}/reaction`);
    }

    const all = await (await host.get(`/api/admin/events/${event.id}/photos`)).json();
    expect(all.counts.loved).toBe(2);
    expect(Object.fromEntries((all.photos as Photo[]).map((p) => [p.id, p.reactions]))).toEqual({ [quiet]: 0, [loved]: 3, [liked]: 1 });
    expect((all.photos as Photo[]).some((p) => "reacted" in p)).toBe(false);

    const top = await (await host.get(`/api/admin/events/${event.id}/photos?loved=1`)).json();
    expect((top.photos as Photo[]).map((p) => p.id)).toEqual([loved, liked]);
    expect(top.nextCursorLoves).toBeNull();
    expect((await host.get(`/api/admin/events/${event.id}/photos?loved=1&before=1&beforeLoves=-1`)).status()).toBe(400);
    const ids = await (await host.get(`/api/admin/events/${event.id}/photos?loved=1&ids=1`)).json();
    expect(ids.ids).toEqual([loved, liked]);

    const stats = await (await host.get(`/api/admin/stats?eventId=${event.id}`)).json();
    expect(stats.reactions.total).toBe(4);
    expect(stats.reactions.top.map((p: { id: string }) => p.id)).toEqual([loved, liked]);

    // Hidden, its hearts stop counting; deleted, they go.
    await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "hide", ids: [loved] } });
    expect((await (await host.get(`/api/admin/stats?eventId=${event.id}`)).json()).reactions.total).toBe(1);
    await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "delete", ids: [liked] } });
    expect((await (await host.get(`/api/admin/stats?eventId=${event.id}`)).json()).reactions).toEqual({ total: 0, top: [] });
  });
});
