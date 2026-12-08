import { expect, test, type APIRequestContext } from "@playwright/test";
import { importPhotos } from "../adminHelpers";
import { admin, client, createEvent, signIn } from "../helpers";

async function pageThrough(host: APIRequestContext, eventId: string, query = ""): Promise<string[]> {
  const seen: string[] = [];
  let cursor: number | null = null;
  let cursorId: string | null = null;
  do {
    const q = new URLSearchParams(query);
    if (cursor) q.set("before", String(cursor));
    if (cursorId) q.set("beforeId", cursorId);
    const page = await (await host.get(`/api/admin/events/${eventId}/photos?${q}`)).json();
    seen.push(...page.photos.map((p: { id: string }) => p.id));
    cursor = page.nextCursor;
    cursorId = page.nextCursorId;
  } while (cursor);
  return seen;
}

test.describe("moderation API", () => {
  test.describe.configure({ timeout: 120_000 });

  test("pages through every photo, including those sharing a millisecond, and caps a bulk request at 500", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const imported = await importPhotos(host, event.id, 210);

    const seen = await pageThrough(host, event.id);
    expect(seen).toHaveLength(210);
    expect(new Set(seen)).toEqual(new Set(imported));

    // The server cap is deliberate: the admin sends bigger selections in chunks.
    const ids = [...imported, ...Array.from({ length: 291 }, (_, i) => `missing-${i}`)];
    expect(ids).toHaveLength(501);
    const res = await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "hide", ids } });
    expect(res.status()).toBe(200);
    expect((await res.json()).changed).toBeLessThanOrEqual(500);
  });

  test("counts and the id listing follow the filters and the event scope", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const [event, other] = [await createEvent(host), await createEvent(host)];
    const ids = await importPhotos(host, event.id, 5);
    await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "hide", ids: ids.slice(0, 2) } });
    await host.post(`/api/admin/events/${event.id}/photos`, { data: { action: "favorite", ids: ids.slice(0, 1) } });

    const first = await (await host.get(`/api/admin/events/${event.id}/photos`)).json();
    expect(first.counts).toMatchObject({ all: 5, visible: 3, hidden: 2, pending: 0, favorites: 1 });
    expect((await (await host.get(`/api/admin/events/${event.id}/photos?counts=1`)).json()).counts.hidden).toBe(2);
    // Later pages don't recount.
    expect((await (await host.get(`/api/admin/events/${event.id}/photos?before=${Date.now() + 1000}`)).json()).counts).toBeUndefined();

    const hidden = await (await host.get(`/api/admin/events/${event.id}/photos?status=hidden&ids=1`)).json();
    expect(new Set(hidden.ids)).toEqual(new Set(ids.slice(0, 2)));
    expect(hidden.pendingVideos).toEqual([]);
    expect((await (await host.get(`/api/admin/events/${other.id}/photos?ids=1`)).json()).ids).toEqual([]);

    // An organizer of the other event can neither count nor list this one.
    const email = `org${Date.now()}@example.test`;
    const { password } = await (await host.post("/api/admin/accounts", { data: { email, role: "organizer", eventIds: [other.id] } })).json();
    const org = await signIn(baseURL!, email, password);
    for (const q of ["counts=1", "ids=1", ""]) expect((await org.get(`/api/admin/events/${event.id}/photos?${q}`)).status()).toBe(404);
    expect((await org.get(`/api/admin/events/${other.id}/photos?counts=1`)).status()).toBe(200);
    // Signed out: refused.
    expect((await (await client(baseURL!)).get(`/api/admin/events/${event.id}/photos?ids=1`)).status()).toBe(401);
  });

  test("bulk actions reject malformed input with a 400 and never touch another event", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const [a, b] = [await createEvent(host), await createEvent(host)];
    const [photoA] = await importPhotos(host, a.id, 1);
    const url = `/api/admin/events/${b.id}/photos`;
    for (const data of [{ action: "approve", ids: "x" }, { action: "approve", ids: [1, 2] }, { action: "approve" }, { action: "explode", ids: [photoA] }]) {
      expect((await host.post(url, { data })).status()).toBe(400);
    }
    expect((await host.post(url, { headers: { "Content-Type": "application/json" }, data: "{not json" })).status()).toBe(400);
    // Another event's photo id through this event's route: nothing changes.
    expect(await (await host.post(url, { data: { action: "delete", ids: [photoA] } })).json()).toEqual({ changed: 0 });
    expect(await pageThrough(host, a.id)).toEqual([photoA]);
    // A cursor id from elsewhere or a bogus time is harmless.
    for (const q of ["before=abc", `before=1&beforeId=${photoA}`, "status=bogus"]) expect((await host.get(`${url}?${q}`)).status()).toBe(200);
  });
});
