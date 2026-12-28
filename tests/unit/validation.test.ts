import { describe, expect, it } from "vitest";
import { parseAccountInput, parseEventInput, parseGuestName } from "@/lib/validation";

describe("parseAccountInput", () => {
  it("requires a valid email on create, the sign-in address, stored lowercase", () => {
    expect(parseAccountInput({ role: "organizer" }, false)).toEqual({ ok: false, errors: { email: "required" } });
    expect(parseAccountInput({ email: "  ", role: "organizer" }, false)).toEqual({ ok: false, errors: { email: "required" } });
    expect(parseAccountInput({ email: "not-an-email", role: "organizer" }, false)).toEqual({ ok: false, errors: { email: "invalid" } });
    expect(parseAccountInput({ email: " Lea@Example.COM ", role: "organizer" }, false)).toEqual({ ok: true, value: { email: "lea@example.com", role: "organizer" } });
  });

  it("never lets an update empty the email, but leaves it alone when absent", () => {
    expect(parseAccountInput({ email: null }, true)).toEqual({ ok: false, errors: { email: "required" } });
    expect(parseAccountInput({ email: "" }, true)).toEqual({ ok: false, errors: { email: "required" } });
    expect(parseAccountInput({ name: "Léa" }, true)).toEqual({ ok: true, value: { name: "Léa" } });
  });

  it("makes the username optional, still checked when given", () => {
    expect(parseAccountInput({ email: "a@b.test", role: "owner", username: "No Spaces!" }, false)).toEqual({ ok: false, errors: { username: "invalid" } });
    expect(parseAccountInput({ email: "a@b.test", role: "owner", username: "Lea" }, false)).toMatchObject({ ok: true, value: { username: "lea" } });
  });
});

describe("parseEventInput", () => {
  it("requires a name on create but not on patch", () => {
    expect(parseEventInput({}, false).ok).toBe(false);
    expect(parseEventInput({}, true)).toEqual({ ok: true, value: {} });
  });

  it("returns only the keys present in a patch", () => {
    expect(parseEventInput({ uploadsOpen: false }, true)).toEqual({ ok: true, value: { uploadsOpen: false } });
  });

  it("takes the videos and live camera switches as booleans only", () => {
    expect(parseEventInput({ allowVideos: true }, true)).toEqual({ ok: true, value: { allowVideos: true } });
    expect(parseEventInput({ allowVideos: "yes" }, true).ok).toBe(false);
    expect(parseEventInput({ liveCamera: true }, true)).toEqual({ ok: true, value: { liveCamera: true } });
    expect(parseEventInput({ liveCamera: 1 }, true).ok).toBe(false);
  });

  it("takes the guest deletion switch as a boolean only", () => {
    expect(parseEventInput({ guestDeletion: false }, true)).toEqual({ ok: true, value: { guestDeletion: false } });
    expect(parseEventInput({ guestDeletion: "no" }, true)).toEqual({ ok: false, errors: { guestDeletion: "Expected a boolean" } });
  });

  it("rejects a short access code and accepts null to remove it", () => {
    const short = parseEventInput({ accessCode: "12345" }, true);
    expect(short.ok).toBe(false);
    expect(parseEventInput({ accessCode: null }, true)).toEqual({ ok: true, value: { accessCode: null } });
    expect(parseEventInput({ accessCode: " 123456 " }, true)).toEqual({ ok: true, value: { accessCode: "123456" } });
  });

  it("validates enums, colors, dates and the quota", () => {
    const result = parseEventInput(
      { moderation: "later", accentColor: "red", eventDate: "17/10/2026", maxPhotosPerGuest: -1, captureMode: "video" },
      true,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(Object.keys(result.errors).sort()).toEqual(["accentColor", "captureMode", "eventDate", "maxPhotosPerGuest", "moderation"]);
    }
  });

  it("normalises a valid create", () => {
    const result = parseEventInput({ name: "  Wedding  ", accentColor: "#ABCDEF", captureMode: "both" }, false);
    expect(result).toEqual({ ok: true, value: { name: "Wedding", description: "", accentColor: "#abcdef", captureMode: "both" } });
  });

  it("refuses non-object bodies", () => {
    expect(parseEventInput("hello", false).ok).toBe(false);
    expect(parseEventInput(null, true).ok).toBe(false);
  });
});

describe("parseGuestName", () => {
  it("strips control characters and trims to 40 chars", () => {
    expect(parseGuestName("Ca\u0000mi\nlle ")).toBe("Camille");
    expect(parseGuestName("x".repeat(60))).toHaveLength(40);
    expect(parseGuestName("   ")).toBeNull();
    expect(parseGuestName(42)).toBeNull();
  });

  it("replaces unpaired surrogates, keeps emoji and accents whole", () => {
    expect(parseGuestName("Zoé 🎉👋🏽")).toBe("Zoé 🎉👋🏽");
    expect(parseGuestName("A\ud800B")).toBe("A�B");
    expect(parseGuestName("A\udc00B")).toBe("A�B");
    expect(parseGuestName("\udc00\ud800")).toBe("��");
    expect(parseGuestName("\ud800".repeat(60))).toBe("�".repeat(40));
    // A pair cut by the 40-unit limit is dropped, not left half.
    expect(parseGuestName("x".repeat(39) + "🎉")).toBe("x".repeat(39));
    expect(parseGuestName("x".repeat(38) + "🎉")).toBe("x".repeat(38) + "🎉");
    for (const name of ["\ud800".repeat(40), "a\udbff", "🎉".repeat(30), "\udfff🎉\ud800"]) {
      // encodeURIComponent throws on an unpaired surrogate.
      expect(() => encodeURIComponent(parseGuestName(name)!)).not.toThrow();
    }
  });
});

describe("parseShareLinkInput", () => {
  it("generates the password when none is given, and defaults to 30 days with downloads", async () => {
    const { parseShareLinkInput } = await import("@/lib/validation");
    expect(parseShareLinkInput({})).toEqual({ ok: true, value: { password: null, label: "", allowDownload: true, favoritesOnly: false, expiresInDays: 30 } });
  });

  it("refuses a short password and an out-of-range validity", async () => {
    const { parseShareLinkInput } = await import("@/lib/validation");
    const res = parseShareLinkInput({ password: "short", expiresInDays: -1 });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(Object.keys(res.errors).sort()).toEqual(["expiresInDays", "password"]);
  });

  it("accepts the new event automation fields", async () => {
    const { parseEventInput } = await import("@/lib/validation");
    const res = parseEventInput({ collectGuestEmails: true, emailGuestsGallery: true, galleryLinkDays: 0, galleryMailIncludesPassword: false }, true);
    expect(res).toEqual({ ok: true, value: { collectGuestEmails: true, emailGuestsGallery: true, galleryLinkDays: 0, galleryMailIncludesPassword: false } });
    expect(parseEventInput({ galleryLinkDays: 99999 }, true).ok).toBe(false);
  });

  it("takes requireGuestName as a boolean only", async () => {
    const { parseEventInput } = await import("@/lib/validation");
    expect(parseEventInput({ requireGuestName: true }, true)).toEqual({ ok: true, value: { requireGuestName: true } });
    expect(parseEventInput({ requireGuestName: "yes" }, true)).toEqual({ ok: false, errors: { requireGuestName: "Expected a boolean" } });
  });
});
