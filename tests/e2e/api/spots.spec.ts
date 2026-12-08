import { expect, test } from "@playwright/test";
import { admin, client, createEvent, photo } from "../helpers";

test.describe("QR codes per table", () => {
  test("photos sent after scanning a table's code are tagged with it", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const other = await createEvent(host);
    const spot = (await (await host.post(`/api/admin/events/${event.id}/spots`, { data: { label: "Table 5" } })).json()).spot;
    const foreign = (await (await host.post(`/api/admin/events/${other.id}/spots`, { data: { label: "Elsewhere" } })).json()).spot;
    expect(spot.id).toMatch(/^[a-z0-9]{10}$/);

    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const send = async (at: string) =>
      (await (await guest.post(`/api/e/${event.slug}/photos?at=${at}`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() } } })).json()).photo.id;
    const tagged = await send(spot.id);
    // Another event's code is ignored: the photo is kept, untagged.
    const untagged = await send(foreign.id);

    const filtered = (await (await host.get(`/api/admin/events/${event.id}/photos?spot=${spot.id}`)).json()).photos.map((p: { id: string }) => p.id);
    expect(filtered).toEqual([tagged]);
    expect(filtered).not.toContain(untagged);
    const listed = (await (await host.get(`/api/admin/events/${event.id}/spots`)).json()).spots;
    expect(listed).toEqual([{ id: spot.id, label: "Table 5", photos: 1 }]);

    // Its QR code, and none for a place of another event.
    const png = await host.get(`/api/admin/events/${event.id}/qr?spot=${spot.id}`);
    expect(png.status()).toBe(200);
    expect(png.headers()["content-type"]).toBe("image/png");
    expect((await host.get(`/api/admin/events/${event.id}/qr?spot=${foreign.id}`)).status()).toBe(404);
    expect(await (await host.get(`/api/admin/events/${event.id}/qr?spot=${spot.id}&format=svg`)).text()).toContain("Table 5");

    // Renamed, then deleted: its photos stay in the album.
    expect((await host.patch(`/api/admin/events/${event.id}/spots/${spot.id}`, { data: { label: "Table des mariés" } })).status()).toBe(200);
    expect((await host.patch(`/api/admin/events/${other.id}/spots/${spot.id}`, { data: { label: "Hijack" } })).status()).toBe(404);
    expect((await host.delete(`/api/admin/events/${event.id}/spots/${spot.id}`)).status()).toBe(200);
    const all = (await (await host.get(`/api/admin/events/${event.id}/photos`)).json()).photos.map((p: { id: string }) => p.id);
    expect(all).toEqual(expect.arrayContaining([tagged, untagged]));
  });

  test("a duplicated event gets the same places, with new codes", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const spot = (await (await host.post(`/api/admin/events/${event.id}/spots`, { data: { label: "Bar" } })).json()).spot;
    const copy = (await (await host.post(`/api/admin/events/${event.id}/duplicate`, { data: { name: "Next year" } })).json()).event;
    const spots = (await (await host.get(`/api/admin/events/${copy.id}/spots`)).json()).spots;
    expect(spots.map((s: { label: string }) => s.label)).toEqual(["Bar"]);
    expect(spots[0].id).not.toBe(spot.id);
  });

  test("adds numbered tables at once, reorders them, and refuses bad input", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const base = `/api/admin/events/${event.id}/spots`;
    const made = await host.post(base, { data: { labels: ["Table 1", "Table 2", "Table 3"] } });
    expect(made.status()).toBe(201);
    const tables = (await made.json()).spots as { id: string; label: string }[];
    expect(tables.map((s) => s.label)).toEqual(["Table 1", "Table 2", "Table 3"]);
    expect(new Set(tables.map((s) => s.id)).size).toBe(3);

    const moved = await host.put(base, { data: { ids: [tables[2].id, tables[0].id, tables[1].id] } });
    expect(moved.status()).toBe(200);
    expect((await moved.json()).spots.map((s: { label: string }) => s.label)).toEqual(["Table 3", "Table 1", "Table 2"]);
    expect((await (await host.get(base)).json()).spots.map((s: { label: string }) => s.label)).toEqual(["Table 3", "Table 1", "Table 2"]);

    for (const data of [{ labels: [] }, { labels: ["ok", ""] }, { labels: ["x".repeat(41)] }, { labels: "Table 1" }, { label: 42 }, { labels: [{ __proto__: { a: 1 } }] }]) {
      expect((await host.post(base, { data })).status(), JSON.stringify(data)).toBe(400);
    }
    expect((await host.post(base, { data: { labels: Array.from({ length: 98 }, (_, i) => `T${i}`) } })).status()).toBe(400);
    expect((await host.post(base, { headers: { "Content-Type": "application/json" }, data: '{"labels":' })).status()).toBe(400);
    for (const data of [{ ids: "x" }, { ids: [1, 2] }, {}]) expect((await host.put(base, { data })).status(), JSON.stringify(data)).toBe(400);
    // Up to 100 places: 97 more fit, the next one doesn't.
    expect((await host.post(base, { data: { labels: Array.from({ length: 97 }, (_, i) => `Spot ${i}`) } })).status()).toBe(201);
    expect((await host.post(base, { data: { label: "One too many" } })).status()).toBe(400);
    // Another host's guest can't touch them.
    const stranger = await client(baseURL!);
    expect((await stranger.put(base, { data: { ids: [] } })).status()).toBe(401);
  });

  test("the guest's phone remembers the place, switches on another code, and tags messages too", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { guestbookEnabled: true });
    const [one, two] = (await (await host.post(`/api/admin/events/${event.id}/spots`, { data: { labels: ["Table 1", "Table 2"] } })).json()).spots;
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const upload = async (query = "") => (await (await guest.post(`/api/e/${event.slug}/photos${query}`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() } } })).json()).photo.id as string;
    const place = async (id: string) => (await (await host.get(`/api/admin/events/${event.id}/photos`)).json()).photos.find((p: { id: string }) => p.id === id)?.spotId;

    // The page names the place of a scanned code; an unknown code is the plain event page.
    const page = await guest.get(`/e/${event.slug}?at=${one.id}`);
    expect(page.status()).toBe(200);
    expect(await page.text()).toContain("Table 1");
    const unknown = await guest.get(`/e/${event.slug}?at=zzzzzzzzzz`);
    expect(unknown.status()).toBe(200);
    expect(await unknown.text()).not.toContain("are tagged Table");

    expect((await (await guest.post(`/api/e/${event.slug}/spot`, { data: { at: one.id } })).json()).spot).toEqual({ id: one.id, label: "Table 1" });
    // Remembered: an upload without the code's parameter, a video or a message, still from table 1.
    expect(await place(await upload())).toBe(one.id);
    expect((await guest.get(`/e/${event.slug}`)).ok()).toBe(true);
    expect(await (await guest.get(`/e/${event.slug}`)).text()).toContain("Table 1");
    const message = await guest.post(`/api/e/${event.slug}/messages`, { multipart: { text: "Bravo !" } });
    expect(message.status()).toBe(201);
    const book = (await (await host.get(`/api/admin/events/${event.id}/messages`)).json()).messages;
    expect(book[0]).toMatchObject({ text: "Bravo !", place: "Table 1" });

    // An unknown code changes nothing; another table's code switches.
    expect((await (await guest.post(`/api/e/${event.slug}/spot`, { data: { at: "zzzzzzzzzz" } })).json()).spot).toBeNull();
    expect((await guest.post(`/api/e/${event.slug}/spot`, { data: { at: ["x"] } })).status()).toBe(200);
    expect(await place(await upload())).toBe(one.id);
    await guest.post(`/api/e/${event.slug}/spot`, { data: { at: two.id } });
    expect(await place(await upload())).toBe(two.id);
    // The code in the upload's address wins over the remembered one.
    expect(await place(await upload(`?at=${one.id}`))).toBe(one.id);

    // A deleted place is forgotten: no place, no error.
    await host.delete(`/api/admin/events/${event.id}/spots/${two.id}`);
    expect(await place(await upload())).toBeNull();
    // The page's messages hold "Table 2" as an example: look for the sentence itself.
    expect(await (await guest.get(`/e/${event.slug}?at=${two.id}`)).text()).not.toContain("are tagged Table");

    // "No place": the photos sent from none, counted apart.
    const none = await (await host.get(`/api/admin/events/${event.id}/photos?spot=none`)).json();
    expect(none.counts.all).toBe(2);
    expect(none.photos.every((p: { spotId: string | null }) => p.spotId === null)).toBe(true);
    // Guests never learn a photo's place from their own list.
    const mine = (await (await guest.get(`/api/e/${event.slug}/photos`)).json()).photos;
    expect(mine.every((p: object) => !("spotId" in p))).toBe(true);
  });

  test("remembering a place needs access to the event and a same-origin request", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { accessCode: "letmein" });
    const [table] = (await (await host.post(`/api/admin/events/${event.id}/spots`, { data: { labels: ["Table 1"] } })).json()).spots;
    const guest = await client(baseURL!);
    expect((await guest.post(`/api/e/${event.slug}/spot`, { data: { at: table.id } })).status()).toBe(403);
    const crossSite = await (await import("@playwright/test")).request.newContext({ baseURL, extraHTTPHeaders: { Origin: "https://evil.example" } });
    expect((await crossSite.post(`/api/e/${event.slug}/spot`, { data: { at: table.id } })).status()).toBe(403);
    expect((await guest.post(`/api/e/does-not-exist-12345678/spot`, { data: { at: table.id } })).status()).toBe(404);
  });

  test("a new event link keeps the places and their codes", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    const [table] = (await (await host.post(`/api/admin/events/${event.id}/spots`, { data: { labels: ["Terrace"] } })).json()).spots;
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    await guest.post(`/api/e/${event.slug}/spot`, { data: { at: table.id } });

    const rotated = (await (await host.post(`/api/admin/events/${event.id}/rotate`)).json()).event;
    expect(rotated.slug).not.toBe(event.slug);
    expect((await guest.get(`/e/${event.slug}?at=${table.id}`)).status()).toBe(404);
    // The new card holds the new link and the same code.
    const svg = await (await host.get(`/api/admin/events/${event.id}/qr?spot=${table.id}&format=svg`)).text();
    expect(svg).toContain("Terrace");
    const page = await guest.get(`/e/${rotated.slug}?at=${table.id}`);
    expect(await page.text()).toContain("Terrace");
    // The phone's remembered place hangs off the event, not the old link.
    const sent = await guest.post(`/api/e/${rotated.slug}/photos`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() } } });
    const id = (await sent.json()).photo.id;
    const listed = (await (await host.get(`/api/admin/events/${event.id}/photos?spot=${table.id}`)).json()).photos.map((p: { id: string }) => p.id);
    expect(listed).toEqual([id]);
  });

  test("prints the cards and zips the codes and the photos by place", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host);
    expect((await host.get(`/api/admin/events/${event.id}/spots/qr`)).status()).toBe(404);
    const [one, two] = (await (await host.post(`/api/admin/events/${event.id}/spots`, { data: { labels: ["Table 1", "Terrasse d'été"] } })).json()).spots;

    const card = await host.get(`/admin/events/${event.id}/poster?spot=${one.id}`);
    expect(card.status()).toBe(200);
    expect(await card.text()).toContain("Table 1");
    const all = await (await host.get(`/admin/events/${event.id}/poster?spot=all`)).text();
    expect(all).toContain("Table 1");
    expect(all).toContain("Terrasse d");
    expect((await host.get(`/admin/events/${event.id}/poster?spot=zzzzzzzzzz`)).status()).toBe(404);

    const codes = await host.get(`/api/admin/events/${event.id}/spots/qr?size=512`);
    expect(codes.status()).toBe(200);
    expect(codes.headers()["content-type"]).toBe("application/zip");
    expect(zipEntries(await codes.body())).toEqual(["01-table-1.png", "02-terrasse-d-ete.png"]);
    expect(zipEntries(await (await host.get(`/api/admin/events/${event.id}/spots/qr?format=svg`)).body())).toEqual(["01-table-1.svg", "02-terrasse-d-ete.svg"]);

    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    for (const at of [one.id, two.id, ""]) await guest.post(`/api/e/${event.slug}/photos${at ? `?at=${at}` : ""}`, { multipart: { photo: { name: "p.jpg", mimeType: "image/jpeg", buffer: await photo() } } });
    const zip = await host.get(`/api/admin/events/${event.id}/archive?places=1`);
    const names = zipEntries(await zip.body()).map((n) => n.split("/")[0]);
    expect(names.sort()).toEqual(["01-table-1", "02-terrasse-d-ete", "no-place"]);
    // Without the option, one flat folder as before.
    expect(zipEntries(await (await host.get(`/api/admin/events/${event.id}/archive`)).body()).every((n) => !n.includes("/"))).toBe(true);
  });
});

/** Entry names from a ZIP's central directory (signature 0x02014b50). */
function zipEntries(zip: Buffer): string[] {
  const names: string[] = [];
  for (let i = 0; i < zip.length - 46; i++) {
    if (zip.readUInt32LE(i) !== 0x02014b50) continue;
    const length = zip.readUInt16LE(i + 28);
    names.push(zip.toString("utf8", i + 46, i + 46 + length));
  }
  return names;
}
