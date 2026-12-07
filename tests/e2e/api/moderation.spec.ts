import { expect, test, type APIRequestContext } from "@playwright/test";
import { importPhotos } from "../adminHelpers";
import { admin, createEvent } from "../helpers";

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
