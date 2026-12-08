import { describe, expect, it } from "vitest";
import { parsePublishInput, parseSouvenirMessage, parseSouvenirSettings, SOUVENIR_MESSAGE_MAX } from "@/lib/souvenir/input";
import { mergeWithPins, scorePhotos, selectSouvenir, SOUVENIR_SIZE, souvenirSize, type Candidate } from "@/lib/souvenir/select";

const HOUR = 3_600_000;
let seq = 0;
/** A plain visible photo, a minute after the previous one, each from its own guest unless told otherwise. */
function photo(over: Partial<Candidate> = {}): Candidate {
  seq++;
  return {
    id: `p${String(seq).padStart(3, "0")}`,
    guestId: `g${seq}`,
    spotId: null,
    createdAt: 1_700_000_000_000 + seq * 60_000,
    status: "visible",
    favorite: false,
    hearts: 0,
    sharpness: 100,
    duplicateOf: null,
    video: false,
    ...over,
  };
}

/** Deterministic shuffle (no Math.random in tests that check determinism). */
function shuffled<T>(list: T[], seed = 7): T[] {
  const out = [...list];
  let x = seed;
  for (let i = out.length - 1; i > 0; i--) {
    x = (x * 1103515245 + 12345) % 2 ** 31;
    const j = x % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

describe("souvenir scoring", () => {
  it("puts the hosts' favorites above everything else, however loved or sharp the rest", () => {
    const fav = photo({ favorite: true, hearts: 0, sharpness: 5 });
    const loved = photo({ hearts: 40, sharpness: 900 });
    const scores = scorePhotos([fav, loved, photo({ hearts: 1 })], 40);
    expect(scores.get(fav.id)!).toBeGreaterThan(scores.get(loved.id)!);
    expect(selectSouvenir([loved, fav], { size: 1, blurryBelow: 40 })).toEqual([fav.id]);
  });

  it("weighs the guests' hearts before sharpness", () => {
    const sharp = photo({ sharpness: 2000 });
    const loved = photo({ hearts: 3, sharpness: 50 });
    expect(selectSouvenir([sharp, loved, photo({ sharpness: 10 })], { size: 1 })).toEqual([loved.id]);
  });

  it("prefers the sharper photo when nothing else tells them apart, and holds blurry ones back", () => {
    const blurry = photo({ sharpness: 3 });
    const sharp = photo({ sharpness: 500 });
    const plain = photo({ sharpness: 120 });
    expect(selectSouvenir([blurry, sharp, plain], { size: 1, blurryBelow: 40 })).toEqual([sharp.id]);
    expect(selectSouvenir([blurry, plain], { size: 1, blurryBelow: 40 })).toEqual([plain.id]);
  });

  it("never takes a pending or hidden photo, even a favorite with hearts", () => {
    const pending = photo({ status: "pending", favorite: true, hearts: 9 });
    const hidden = photo({ status: "hidden", favorite: true, hearts: 9 });
    const plain = photo();
    expect(selectSouvenir([pending, hidden, plain], { size: 10 })).toEqual([plain.id]);
  });

  it("keeps the best photo of a burst only", () => {
    const first = photo({ sharpness: 80 });
    const second = photo({ duplicateOf: first.id, hearts: 2 });
    const third = photo({ duplicateOf: first.id, sharpness: 900 });
    const other = photo();
    const picked = selectSouvenir([first, second, third, other], { size: 10 });
    expect(picked).toEqual([second.id, other.id]);
  });

  it("leaves out the photos it is told to (removed or placed by the hosts) and videos unless asked", () => {
    const clip = photo({ video: true, hearts: 5 });
    const removed = photo({ favorite: true });
    const plain = photo();
    expect(selectSouvenir([clip, removed, plain], { size: 10, exclude: new Set([removed.id]) })).toEqual([plain.id]);
    expect(selectSouvenir([clip, removed, plain], { size: 10, exclude: new Set([removed.id]), videos: true })).toEqual([clip.id, plain.id]);
  });
});

describe("souvenir diversity", () => {
  it("caps one guest's share of the album while others have photos to give", () => {
    const keen = Array.from({ length: 30 }, () => photo({ guestId: "keen", hearts: 5, sharpness: 800 }));
    const others = Array.from({ length: 20 }, () => photo({ sharpness: 50 }));
    const picked = new Set(selectSouvenir([...keen, ...others], { size: 12 }));
    expect(picked.size).toBe(12);
    const fromKeen = keen.filter((p) => picked.has(p.id)).length;
    // max(2, ceil(12 × 0.25)) = 3.
    expect(fromKeen).toBe(3);
  });

  it("caps one table's share too", () => {
    const table = Array.from({ length: 30 }, () => photo({ spotId: "table-1", hearts: 4 }));
    const elsewhere = Array.from({ length: 30 }, (_, i) => photo({ spotId: i % 2 ? "table-2" : null }));
    const picked = new Set(selectSouvenir([...table, ...elsewhere], { size: 20 }));
    // max(2, ceil(20 × 0.34)) = 7.
    expect(table.filter((p) => picked.has(p.id)).length).toBe(7);
  });

  it("lifts the caps when the album couldn't be filled otherwise", () => {
    const keen = Array.from({ length: 10 }, () => photo({ guestId: "keen" }));
    const picked = selectSouvenir([...keen, photo()], { size: 8 });
    expect(picked).toHaveLength(8);
  });

  it("spreads the album over the party instead of one busy minute", () => {
    const start = 1_800_000_000_000;
    const busy = Array.from({ length: 12 }, (_, i) => photo({ createdAt: start + 3 * HOUR + i * 1000 }));
    const spread = Array.from({ length: 6 }, (_, i) => photo({ createdAt: start + i * HOUR }));
    const picked = new Set(selectSouvenir([...busy, ...spread], { size: 6 }));
    expect(busy.filter((p) => picked.has(p.id)).length).toBeLessThanOrEqual(2);
  });
});

describe("souvenir selection", () => {
  it("is deterministic: the same photos give the same album, whatever their order", () => {
    const pool = Array.from({ length: 80 }, (_, i) =>
      photo({ guestId: `g${i % 9}`, spotId: i % 4 ? `t${i % 5}` : null, hearts: (i * 7) % 5, sharpness: (i * 37) % 400, favorite: i % 13 === 0, duplicateOf: i % 11 === 1 ? `p${String(seq - 1).padStart(3, "0")}` : null }),
    );
    const a = selectSouvenir(pool, { size: 30, blurryBelow: 40 });
    expect(selectSouvenir(shuffled(pool), { size: 30, blurryBelow: 40 })).toEqual(a);
    expect(selectSouvenir(shuffled(pool, 99), { size: 30, blurryBelow: 40 })).toEqual(a);
    expect(a).toHaveLength(30);
  });

  it("never holds more than its size, and reads in the order the photos were taken", () => {
    const pool = shuffled(Array.from({ length: 200 }, () => photo({ hearts: seq % 3 })));
    const picked = selectSouvenir(pool, { size: SOUVENIR_SIZE.max });
    expect(picked).toHaveLength(SOUVENIR_SIZE.max);
    const at = new Map(pool.map((p) => [p.id, p.createdAt]));
    expect(picked.map((id) => at.get(id)!)).toEqual([...picked.map((id) => at.get(id)!)].sort((x, y) => x - y));
    expect(selectSouvenir(pool, { size: 0 })).toEqual([]);
  });

  it("clamps the size the hosts type", () => {
    expect(souvenirSize(3)).toBe(SOUVENIR_SIZE.min);
    expect(souvenirSize(5000)).toBe(SOUVENIR_SIZE.max);
    expect(souvenirSize(33.4)).toBe(33);
    expect(souvenirSize("40")).toBe(SOUVENIR_SIZE.default);
  });

  it("puts the pinned photos back where the hosts left them", () => {
    expect(mergeWithPins(["a", "b", "c"], [{ id: "x", position: 0 }, { id: "y", position: 2 }])).toEqual(["x", "a", "y", "b", "c"]);
    // Past the end: at the end. Two on one place: the next one.
    expect(mergeWithPins(["a"], [{ id: "y", position: 9 }, { id: "x", position: 9 }])).toEqual(["a", "x", "y"]);
    expect(mergeWithPins(["a", "b"], [{ id: "x", position: 1 }, { id: "y", position: 1 }])).toEqual(["a", "x", "y", "b"]);
    expect(mergeWithPins([], [{ id: "x", position: 3 }])).toEqual(["x"]);
    expect(mergeWithPins(["a", "b"], [])).toEqual(["a", "b"]);
  });
});

describe("souvenir input", () => {
  it("keeps the hosts' message as plain text with its line breaks", () => {
    expect(parseSouvenirMessage("  Merci !\r\n\r\n\r\n\r\n\r\nÀ bientôt ‮ ")).toBe("Merci !\n\n\nÀ bientôt");
    expect(parseSouvenirMessage("<b>hi</b>")).toBe("<b>hi</b>");
    expect(parseSouvenirMessage("é".repeat(SOUVENIR_MESSAGE_MAX))).toHaveLength(SOUVENIR_MESSAGE_MAX);
    expect(parseSouvenirMessage("é".repeat(SOUVENIR_MESSAGE_MAX + 1))).toBeNull();
    expect(parseSouvenirMessage(42)).toBeNull();
  });

  it("checks the settings one by one", () => {
    expect(parseSouvenirSettings({ size: 40, autoSend: true })).toEqual({ ok: true, value: { size: 40, autoSend: true } });
    expect(parseSouvenirSettings({ size: 4 })).toMatchObject({ ok: false, errors: { size: "invalid" } });
    expect(parseSouvenirSettings({ autoSend: "yes", videos: 1 })).toMatchObject({ ok: false, errors: { autoSend: "invalid", videos: "invalid" } });
    expect(parseSouvenirSettings({ __proto__: { autoSend: true } })).toEqual({ ok: true, value: {} });
    expect(parseSouvenirSettings(JSON.parse('{"__proto__":{"autoSend":true},"constructor":{"x":1}}'))).toEqual({ ok: true, value: {} });
    expect(parseSouvenirSettings([true])).toEqual({ ok: true, value: {} });
  });

  it("fills the publish form from the event's gallery-link settings", () => {
    const defaults = { includePassword: false, allowDownload: true, expiresInDays: 30 };
    expect(parsePublishInput({}, defaults)).toEqual({ ok: true, value: { password: null, includePassword: false, allowDownload: true, expiresInDays: 30, sendEmails: true, resendNewLink: false } });
    expect(parsePublishInput({ password: "short" }, defaults)).toMatchObject({ ok: false, errors: { password: expect.any(String) } });
    expect(parsePublishInput({ password: 12345678 }, defaults)).toMatchObject({ ok: false });
    expect(parsePublishInput({ expiresInDays: -1 }, defaults)).toMatchObject({ ok: false });
    expect(parsePublishInput({ sendEmails: false, includePassword: true, password: "long-enough" }, defaults)).toMatchObject({ ok: true, value: { sendEmails: false, includePassword: true, password: "long-enough" } });
  });
});
