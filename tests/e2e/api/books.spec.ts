import { expect, test, type APIRequestContext } from "@playwright/test";
import { admin, client, createEvent, joinAndUpload } from "../helpers";

/** Local wall-clock time in UTC, `YYYY-MM-DDTHH:mm`, for a programme read in UTC. */
const utc = (ms: number) => new Date(ms).toISOString().slice(0, 16);

async function finished(host: APIRequestContext, eventId: string, bookId: string) {
  let book: { status: string; pages: number | null; total: number; done: number } | undefined;
  await expect
    .poll(
      async () => {
        const { books } = await (await host.get(`/api/admin/events/${eventId}/books`)).json();
        book = books.find((b: { id: string }) => b.id === bookId);
        return book?.status;
      },
      { timeout: 30_000 },
    )
    .toBe("done");
  return book!;
}

test.describe("moments and the photo book", () => {
  test("a programme sorts the photos, filters them, and a book of one moment is written, downloaded and deleted", async ({ baseURL }) => {
    const host = await admin(baseURL!);
    const event = await createEvent(host, { name: "Livre photo" });
    const guest = await client(baseURL!);
    await guest.post(`/api/e/${event.slug}/join`);
    const ids = await joinAndUpload(guest, event.slug, 3);

    // Without a programme: no moment anywhere, and no filter.
    const before = await (await host.get(`/api/admin/events/${event.id}/photos?counts=1`)).json();
    expect(before.moments).toEqual({});
    expect((await host.get(`/api/admin/events/${event.id}/photos?moment=nothing1`)).ok()).toBe(true);

    // A bad programme is refused, field by field.
    expect((await host.put(`/api/admin/events/${event.id}/moments`, { data: { moments: [{ label: "", start: "2026-06-20T15:00" }], timeZone: null } })).status()).toBe(400);
    expect((await host.put(`/api/admin/events/${event.id}/moments`, { data: { moments: [], timeZone: "Mars/Olympus" } })).status()).toBe(400);

    // "Now" holds the photos just sent; "Earlier" none of them.
    const now = Date.now();
    const saved = await host.put(`/api/admin/events/${event.id}/moments`, {
      data: {
        moments: [
          { label: "Now", start: utc(now - 3_600_000), end: utc(now + 3_600_000).slice(11) },
          { label: "Earlier", start: utc(now - 6 * 3_600_000), end: utc(now - 5 * 3_600_000).slice(11) },
        ],
        timeZone: "UTC",
      },
    });
    expect(saved.status()).toBe(200);
    const state = await saved.json();
    const [earlier, current] = state.moments as { id: string; label: string }[];
    expect([earlier.label, current.label]).toEqual(["Earlier", "Now"]);
    expect(state.counts).toEqual({ [current.id]: 3 });

    const list = async (query: string) => (await (await host.get(`/api/admin/events/${event.id}/photos?${query}`)).json()).photos.map((p: { id: string }) => p.id);
    expect((await list(`moment=${current.id}`)).sort()).toEqual([...ids].sort());
    expect(await list(`moment=${earlier.id}`)).toEqual([]);
    expect(await list("moment=none")).toEqual([]);
    // Guests filter the shared album the same way.
    await host.patch(`/api/admin/events/${event.id}`, { data: { sharedAlbum: "during" } });
    const shared = async (moment: string) => (await (await guest.get(`/api/e/${event.slug}/photos?scope=all&moment=${moment}`)).json()).photos.length;
    expect(await shared(current.id)).toBe(3);
    expect(await shared(earlier.id)).toBe(0);

    // A book of an empty moment is refused; of "Now", written in the background.
    expect((await host.post(`/api/admin/events/${event.id}/books`, { data: { moments: [earlier.id] } })).status()).toBe(404);
    expect((await host.post(`/api/admin/events/${event.id}/books`, { data: { format: "letter" } })).status()).toBe(400);
    const created = await host.post(`/api/admin/events/${event.id}/books`, { data: { moments: [current.id], format: "square-21", bleed: true } });
    expect(created.status()).toBe(202);
    const { book } = await created.json();
    const done = await finished(host, event.id, book.id);
    expect(done.total).toBe(3);

    const res = await host.get(`/api/admin/events/${event.id}/books/${book.id}`);
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toBe("application/pdf");
    expect(res.headers()["content-disposition"]).toContain('filename="book-livre-photo-square-21.pdf"');
    const pdf = (await res.body()).toString("latin1");
    expect(pdf.startsWith("%PDF-")).toBe(true);
    expect(pdf.match(/\/Type \/Page\b/g)?.length).toBe(done.pages);

    // Guests can't reach it; deleting removes it.
    expect((await guest.get(`/api/admin/events/${event.id}/books/${book.id}`)).status()).toBe(401);
    expect((await host.delete(`/api/admin/events/${event.id}/books/${book.id}`)).status()).toBe(200);
    expect((await host.get(`/api/admin/events/${event.id}/books/${book.id}`)).status()).toBe(404);
    expect((await (await host.get(`/api/admin/events/${event.id}/books`)).json()).books).toEqual([]);

    // Removing the programme turns the moments off again.
    await host.put(`/api/admin/events/${event.id}/moments`, { data: { moments: [], timeZone: null } });
    expect((await (await host.get(`/api/admin/events/${event.id}/photos?counts=1`)).json()).moments).toEqual({});
  });
});
