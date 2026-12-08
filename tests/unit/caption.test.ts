import { describe, expect, it } from "vitest";
import { CAPTION_MAX, captionLength, decodeCaptionHeader, encodeCaptionHeader, normalizeCaption, parseCaption } from "@/lib/caption";
import { canReadCaption, captionsOpen, captionWrite, guestCaptionStatus, type CaptionPhoto } from "@/lib/policy";
import { DEFAULT_WALL, parseWallStyle } from "@/lib/wall";

// Built from code points: the escapes stay readable, whatever the editor does with invisible characters.
const cp = (...points: number[]) => String.fromCodePoint(...points);

describe("caption normalization", () => {
  it("collapses whitespace, line breaks and tabs into single spaces, and trims", () => {
    expect(normalizeCaption("  Uncle   Tom's\n\nspeech\t ")).toBe("Uncle Tom's speech");
    expect(normalizeCaption(`a${cp(0x2028)}b${cp(0x2029)}c${cp(0x85)}d\r\ne`)).toBe("a b c d e");
    // No-break and ideographic spaces are spaces too.
    expect(normalizeCaption(`a${cp(0xa0)}${cp(0x3000)}b`)).toBe("a b");
  });

  it("is null when nothing is left", () => {
    expect(normalizeCaption("")).toBeNull();
    expect(normalizeCaption("   \n\t ")).toBeNull();
    expect(normalizeCaption(cp(0x202e, 0x200f, 0xfeff, 0x0))).toBeNull();
  });

  it("drops control characters and bidirectional overrides", () => {
    expect(normalizeCaption(`a${cp(0)}b${cp(7)}c${cp(0x1b)}[31md${cp(0x7f)}e${cp(0x9b)}f`)).toBe("abc[31mdef");
    // "gpj.exe" shown as "exe.jpg": the override goes, the text stays in its order.
    expect(normalizeCaption(`photo${cp(0x202e)}gpj.exe`)).toBe("photogpj.exe");
    for (const point of [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069, 0x200e, 0x200f, 0x061c, 0xfeff]) {
      expect(normalizeCaption(`a${cp(point)}b`), point.toString(16)).toBe("ab");
    }
  });

  it("keeps emoji whole, zero-width joiners and flags included", () => {
    const family = cp(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
    const flag = cp(0x1f1eb, 0x1f1f7);
    expect(normalizeCaption(`${family} ${flag} 🥂`)).toBe(`${family} ${flag} 🥂`);
  });

  it("composes accents (NFC), so the same word is stored the same way", () => {
    expect(normalizeCaption(`Le${cp(0x301)}a`)).toBe("Léa");
    expect(normalizeCaption(`Le${cp(0x301)}a`)!.length).toBe(3);
  });

  it("drops half surrogate pairs", () => {
    expect(normalizeCaption(`a${String.fromCharCode(0xd83d)}b${String.fromCharCode(0xdc4b)}c`)).toBe("abc");
  });

  it("leaves markup as text: it is never parsed", () => {
    expect(normalizeCaption("<script>alert(1)</script> & <b>hi</b>")).toBe("<script>alert(1)</script> & <b>hi</b>");
  });
});

describe("caption length", () => {
  it("counts code points, not UTF-16 units or bytes", () => {
    expect(captionLength("🥂")).toBe(1);
    expect("🥂".length).toBe(2);
    expect(captionLength("é")).toBe(1);
  });

  it(`takes ${CAPTION_MAX} code points and refuses one more, emoji included`, () => {
    expect(parseCaption("a".repeat(CAPTION_MAX))).toEqual({ ok: true, caption: "a".repeat(CAPTION_MAX) });
    expect(parseCaption("a".repeat(CAPTION_MAX + 1))).toEqual({ ok: false, error: "too_long" });
    // 140 emoji are 280 UTF-16 units: still within the limit.
    expect(parseCaption("🎉".repeat(CAPTION_MAX)).ok).toBe(true);
    expect(parseCaption("🎉".repeat(CAPTION_MAX + 1))).toEqual({ ok: false, error: "too_long" });
  });

  it("counts after normalization: spaces collapsed and controls dropped don't count", () => {
    expect(parseCaption(`${"a ".repeat(70)}${" ".repeat(500)}`)).toEqual({ ok: true, caption: "a ".repeat(70).trim() });
    expect(parseCaption(`${"a".repeat(CAPTION_MAX)}${cp(0x202e).repeat(50)}`).ok).toBe(true);
  });

  it("refuses a huge text before any work on it", () => {
    expect(parseCaption(" ".repeat(1_000_000))).toEqual({ ok: false, error: "too_long" });
  });
});

describe("caption input", () => {
  it("takes a string or null, nothing else", () => {
    expect(parseCaption(null)).toEqual({ ok: true, caption: null });
    expect(parseCaption("   ")).toEqual({ ok: true, caption: null });
    for (const value of [undefined, 42, true, ["a"], { a: 1 }]) expect(parseCaption(value)).toEqual({ ok: false, error: "invalid" });
  });

  it("travels in a percent-encoded header with videos", () => {
    const caption = "Tonton Tom 🥂 «discours»";
    expect(decodeCaptionHeader(encodeCaptionHeader(caption))).toEqual({ ok: true, caption });
    expect(decodeCaptionHeader(null)).toEqual({ ok: true, caption: null });
    expect(decodeCaptionHeader("%E0%A4%A")).toEqual({ ok: false, error: "invalid" });
    expect(decodeCaptionHeader(encodeCaptionHeader("a".repeat(CAPTION_MAX + 1)))).toEqual({ ok: false, error: "too_long" });
  });
});

describe("caption rules", () => {
  const event = { id: "e1", guestCaptions: true };
  const off = { id: "e1", guestCaptions: false };
  const photo = (over: Partial<CaptionPhoto> = {}): CaptionPhoto => ({ eventId: "e1", guestId: "alice", status: "visible", caption: "Hello", captionStatus: "visible", ...over });
  const admin = { admin: { all: false as const, eventIds: ["e1"] } };

  it("are on unless the hosts turn them off", () => {
    expect(captionsOpen({})).toBe(true);
    expect(captionsOpen({ guestCaptions: true })).toBe(true);
    expect(captionsOpen({ guestCaptions: false })).toBe(false);
  });

  it("show a visible caption to everyone who sees the photo, a waiting one to its author only", () => {
    expect(canReadCaption(event, photo(), { guestId: "bob" })).toBe(true);
    expect(canReadCaption(event, photo(), {})).toBe(true);
    const pending = photo({ captionStatus: "pending" });
    expect(canReadCaption(event, pending, { guestId: "alice" })).toBe(true);
    expect(canReadCaption(event, pending, { guestId: "bob" })).toBe(false);
    expect(canReadCaption(event, pending, {})).toBe(false);
  });

  it("keep a hidden caption for the hosts, its author included", () => {
    const hidden = photo({ captionStatus: "hidden" });
    expect(canReadCaption(event, hidden, { guestId: "alice" })).toBe(false);
    expect(canReadCaption(event, hidden, { guestId: "bob" })).toBe(false);
    expect(canReadCaption(event, hidden, admin)).toBe(true);
  });

  it("show none to guests and links once the hosts turn captions off, every one to the hosts", () => {
    expect(canReadCaption(off, photo(), { guestId: "alice" })).toBe(false);
    expect(canReadCaption(off, photo(), {})).toBe(false);
    expect(canReadCaption(off, photo({ captionStatus: "pending" }), admin)).toBe(true);
    // Another event's admin is nobody here.
    expect(canReadCaption(event, photo({ captionStatus: "pending" }), { admin: { all: false, eventIds: ["e2"] } })).toBe(false);
  });

  it("have nothing to show without a caption, or for another event's photo", () => {
    expect(canReadCaption(event, photo({ caption: null, captionStatus: null }), admin)).toBe(false);
    expect(canReadCaption(event, photo({ caption: null, captionStatus: "hidden" }), admin)).toBe(false);
    expect(canReadCaption(event, photo({ eventId: "e2" }), admin)).toBe(false);
  });

  it("let only the author write, on a photo not hidden, while captions are on and the hosts didn't lock it", () => {
    expect(captionWrite(event, photo(), { guestId: "alice" })).toBe("ok");
    expect(captionWrite(event, photo({ caption: null, captionStatus: null }), { guestId: "alice" })).toBe("ok");
    expect(captionWrite(event, photo({ captionStatus: "pending" }), { guestId: "alice" })).toBe("ok");
    expect(captionWrite(event, photo({ status: "pending" }), { guestId: "alice" })).toBe("ok");
    // One answer for "not yours" and "not there": ids can't be probed.
    expect(captionWrite(event, photo(), { guestId: "bob" })).toBe("not_found");
    expect(captionWrite(event, photo(), {})).toBe("not_found");
    expect(captionWrite(event, photo({ status: "hidden" }), { guestId: "alice" })).toBe("not_found");
    expect(captionWrite(event, photo({ eventId: "e2" }), { guestId: "alice" })).toBe("not_found");
    expect(captionWrite(off, photo(), { guestId: "alice" })).toBe("captions_off");
    expect(captionWrite(event, photo({ captionStatus: "hidden" }), { guestId: "alice" })).toBe("caption_locked");
    expect(captionWrite(event, photo({ caption: null, captionStatus: "hidden" }), { guestId: "alice" })).toBe("caption_locked");
    // The photo booth is a shared kiosk: its photos are never captioned from it.
    expect(captionWrite(event, photo(), { guestId: "alice", booth: true })).toBe("forbidden");
    expect(captionWrite(event, photo(), { guestId: "bob", booth: true })).toBe("not_found");
  });

  it("follow the event's moderation", () => {
    expect(guestCaptionStatus({ moderation: "post" })).toBe("visible");
    expect(guestCaptionStatus({ moderation: "pre" })).toBe("pending");
    expect(guestCaptionStatus({})).toBe("visible");
  });
});

describe("the wall's captions", () => {
  it("are off by default and read from the stored style", () => {
    expect(DEFAULT_WALL.showCaptions).toBe(false);
    expect(parseWallStyle({}).showCaptions).toBe(false);
    expect(parseWallStyle({ showCaptions: true }).showCaptions).toBe(true);
    expect(parseWallStyle({ showCaptions: "yes" }).showCaptions).toBe(false);
  });
});
