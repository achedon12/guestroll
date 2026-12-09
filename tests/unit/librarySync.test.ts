import { describe, expect, it } from "vitest";
import { parseImmichUrl } from "@/lib/library/settings";
import { BACKOFF_MS, MAX_ATTEMPTS, nextAttemptDelay, parseTargetBody, syncFileName, takes } from "@/lib/library/sync";
import { parseMultipart } from "../fakes/immich";

describe("library sync queue", () => {
  it("waits longer after each failure, and gives up after six", () => {
    expect([1, 2, 3, 4, 5].map(nextAttemptDelay)).toEqual([60_000, 300_000, 900_000, 3_600_000, 21_600_000]);
    expect(nextAttemptDelay(9)).toBe(BACKOFF_MS.at(-1));
    expect(MAX_ATTEMPTS).toBe(6);
    // A little over seven hours between the first try and the last.
    expect(BACKOFF_MS.reduce((a, b) => a + b) / 3_600_000).toBeCloseTo(7.35, 2);
  });

  it("takes published photos only, favorites and videos as the event asks", () => {
    const on = { enabled: true, scope: "visible" as const, videos: true };
    const photo = { status: "visible" as const, favorite: false, mediaType: null };
    expect(takes(on, photo)).toBe(true);
    expect(takes(on, { ...photo, status: "pending" })).toBe(false);
    expect(takes(on, { ...photo, status: "hidden" })).toBe(false);
    expect(takes({ ...on, enabled: false }, photo)).toBe(false);
    expect(takes({ ...on, scope: "favorites" }, photo)).toBe(false);
    expect(takes({ ...on, scope: "favorites" }, { ...photo, favorite: true })).toBe(true);
    expect(takes({ ...on, videos: false }, { ...photo, mediaType: "video/mp4" })).toBe(false);
    expect(takes(on, { ...photo, mediaType: "video/mp4" })).toBe(true);
  });

  it("names a file the same way every time, sorted by time", () => {
    const photo = { id: "1a2b3c4d-0000-4000-8000-000000000000", guestName: "Élodie M.", mediaType: null, createdAt: Date.UTC(2026, 9, 17, 21, 4, 33) };
    expect(syncFileName(photo)).toBe("2026-10-17_21-04-33-elodie-m-1a2b3c4d.jpg");
    expect(syncFileName({ ...photo, guestName: null, mediaType: "video/quicktime" })).toBe("2026-10-17_21-04-33-guest-1a2b3c4d.mov");
  });

  it("checks the event's album or folder", () => {
    expect(parseTargetBody("immich", { enabled: true, album: "  Julie\n& Thomas " })).toEqual({ value: { enabled: true, auto: true, scope: "visible", videos: true, album: "Julie & Thomas" } });
    expect(parseTargetBody("immich", { album: "x".repeat(101) })).toEqual({ errors: { album: "invalid" } });
    expect(parseTargetBody("webdav", { album: "2026/../etc" })).toEqual({ errors: { album: "invalid" } });
    expect(parseTargetBody("webdav", { album: "/Weddings/Julie/", scope: "favorites", videos: false, auto: false })).toMatchObject({ value: { album: "Weddings/Julie", scope: "favorites", videos: false, auto: false } });
  });

  it("reads an Immich address with or without /api, and nothing but http(s)", () => {
    expect(parseImmichUrl("http://192.168.1.20:2283/")).toBe("http://192.168.1.20:2283");
    expect(parseImmichUrl("https://photos.example.com/api")).toBe("https://photos.example.com");
    expect(parseImmichUrl("https://example.com/immich/api/")).toBe("https://example.com/immich");
    for (const bad of ["ftp://x", "https://user:pw@photos.example.com", "not a url", "https://x/?a=1", 42]) expect(parseImmichUrl(bad), String(bad)).toBeNull();
  });
});

describe("fake Immich's multipart reader", () => {
  it("reads fields and files", () => {
    const body = Buffer.from('--b\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--b\r\nContent-Disposition: form-data; name="f"; filename="x.jpg"\r\nContent-Type: image/jpeg\r\n\r\nDATA\r\n--b--\r\n');
    expect(parseMultipart(body, "multipart/form-data; boundary=b")).toEqual({ fields: { a: "1" }, files: { f: { filename: "x.jpg", type: "image/jpeg", data: Buffer.from("DATA") } } });
  });
});
