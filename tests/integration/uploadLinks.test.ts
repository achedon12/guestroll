import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>>;
beforeEach(async () => (env = await freshEnv()));
afterEach(() => env.cleanup());

describe("photographer links", () => {
  it("stop working once expired or revoked, and count their own photos only", async () => {
    const events = await import("@/lib/events");
    const photos = await import("@/lib/photos");
    const links = await import("@/lib/uploadLinks");
    const event = events.createEvent({ name: "Wedding" });
    const other = events.createEvent({ name: "Other" });

    const open = links.createUploadLink({ eventId: event.id, credit: "Studio", holdForReview: false, expiresAt: null });
    const soon = links.createUploadLink({ eventId: event.id, credit: "Second", holdForReview: true, expiresAt: Date.now() + 60_000 });
    expect(links.isUploadLinkActive(open)).toBe(true);
    expect(links.isUploadLinkActive(soon, Date.now() + 120_000)).toBe(false);
    expect(links.getUploadLinkByToken(open.token)?.id).toBe(open.id);
    expect(links.getUploadLinkByToken("Not-A-Token")).toBeUndefined();

    const add = (eventId: string, guestId: string) =>
      photos.insertPhoto({ id: crypto.randomUUID(), eventId, guestId, guestName: null, width: 4, height: 3, bytes: 1, status: "visible" });
    add(event.id, links.linkGuestId(open.id));
    add(event.id, links.linkGuestId(open.id));
    add(event.id, "guest-1");
    add(other.id, links.linkGuestId(soon.id));
    expect(links.countLinkPhotos(event.id)).toEqual(new Map([[open.id, 2]]));
    // Created in the same millisecond: the order between them is not the point.
    expect(new Map(links.photographerLinks(event.id).map((l) => [l.credit, l.photos]))).toEqual(new Map([["Second", 0], ["Studio", 2]]));

    expect(links.revokeUploadLink(open.id, other.id)).toBe(false);
    expect(links.revokeUploadLink(open.id, event.id)).toBe(true);
    expect(links.isUploadLinkActive(links.getUploadLinkByToken(open.token)!)).toBe(false);
    expect(links.revokeUploadLink(open.id, event.id)).toBe(false);
  });

  it("caps the open links of an event", async () => {
    const events = await import("@/lib/events");
    const links = await import("@/lib/uploadLinks");
    const event = events.createEvent({ name: "Busy" });
    for (let i = 0; i < links.MAX_UPLOAD_LINKS; i++) links.createUploadLink({ eventId: event.id, credit: `P${i}`, holdForReview: false, expiresAt: null });
    expect(() => links.createUploadLink({ eventId: event.id, credit: "One more", holdForReview: false, expiresAt: null })).toThrow(links.TooManyUploadLinks);
    // A revoked one frees a place.
    links.revokeUploadLink(links.listUploadLinks(event.id)[0].id, event.id);
    expect(links.createUploadLink({ eventId: event.id, credit: "One more", holdForReview: false, expiresAt: null }).credit).toBe("One more");
  });
});
