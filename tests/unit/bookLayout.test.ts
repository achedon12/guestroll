import { describe, expect, it } from "vitest";
import { BOOK_FORMATS, fitInside, pageGeometry, planPages, printPixels, type LayoutItem, type Rect } from "@/lib/book/layout";
import { parseBookOptions, readBookOptions } from "@/lib/book/options";

const A4 = { w: 595.28, h: 841.89 };
const BLEED = (3 * 72) / 25.4;

const inside = (r: Rect, box: Rect) => r.x >= box.x - 1e-6 && r.y >= box.y - 1e-6 && r.x + r.w <= box.x + box.w + 1e-6 && r.y + r.h <= box.y + box.h + 1e-6;
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;

/** A mixed album: phones in portrait and landscape, a few squares and a panorama. */
function album(n: number): LayoutItem[] {
  const shapes = [4 / 3, 3 / 4, 3 / 4, 4 / 3, 1, 16 / 9, 3 / 4, 4 / 3, 9 / 16, 4.5];
  return Array.from({ length: n }, (_, i) => ({ aspect: shapes[(i * 7) % shapes.length], favorite: i % 11 === 0 }));
}

describe("page sizes", () => {
  it("are the trim size, plus 3 mm on every side with bleed", () => {
    const plain = pageGeometry("a4-portrait", false);
    expect(plain.width).toBeCloseTo(A4.w, 1);
    expect(plain.height).toBeCloseTo(A4.h, 1);
    const bled = pageGeometry("a4-portrait", true);
    expect(bled.width).toBeCloseTo(A4.w + 2 * BLEED, 1);
    expect(bled.trim).toMatchObject({ x: BLEED, y: BLEED });
    expect(bled.trim.w).toBeCloseTo(A4.w, 1);
    expect(pageGeometry("a5-landscape", false).width).toBeCloseTo(A4.w, 1);
    const square = pageGeometry("square-21", false);
    expect(square.width).toBeCloseTo(square.height, 6);
    // The content stays inside the trim, with a margin a guillotine can't reach.
    for (const format of BOOK_FORMATS) {
      const g = pageGeometry(format, true);
      expect(inside(g.content, g.trim)).toBe(true);
      expect(g.content.x - g.trim.x).toBeGreaterThanOrEqual((10 * 72) / 25.4 - 1e-6);
    }
  });
});

describe("photo layouts", () => {
  for (const format of BOOK_FORMATS) {
    it(`places every photo once, in order, whole and inside the page (${format})`, () => {
      const g = pageGeometry(format, false);
      const items = album(57);
      const pages = planPages(items, g.content, { gap: g.gap, captionHeight: 12 });
      const placed = pages.flatMap((p) => p.slots.map((s) => s.index));
      expect(placed).toEqual(items.map((_, i) => i));
      for (const page of pages) {
        expect(page.slots.length).toBeGreaterThanOrEqual(1);
        expect(page.slots.length).toBeLessThanOrEqual(4);
        expect(page.rows.reduce((a, b) => a + b, 0)).toBe(page.slots.length);
        for (const slot of page.slots) {
          expect(inside(slot, g.content), `${format} ${JSON.stringify(slot)}`).toBe(true);
          // No crop: the slot has the photo's own shape (panoramas past 5:1 are fitted inside theirs).
          const aspect = Math.min(Math.max(items[slot.index].aspect, 0.2), 5);
          expect(slot.w / slot.h).toBeCloseTo(aspect, 6);
        }
        for (const [i, a] of page.slots.entries()) for (const b of page.slots.slice(i + 1)) expect(overlap(a, b)).toBe(false);
      }
    });
  }

  it("varies the pages: several counts and arrangements in a real album", () => {
    const g = pageGeometry("a4-portrait", false);
    const pages = planPages(album(80), g.content, { gap: g.gap, captionHeight: 0 });
    expect(new Set(pages.map((p) => p.slots.length)).size).toBeGreaterThanOrEqual(2);
    expect(new Set(pages.map((p) => p.rows.join())).size).toBeGreaterThanOrEqual(3);
    // Never the same arrangement many pages in a row.
    let run = 1;
    for (let i = 1; i < pages.length; i++) {
      run = pages[i].rows.join() === pages[i - 1].rows.join() ? run + 1 : 1;
      expect(run).toBeLessThan(6);
    }
  });

  it("stacks landscapes on a portrait page and sets portraits side by side", () => {
    const g = pageGeometry("a4-portrait", false);
    const landscapes = planPages(Array.from({ length: 2 }, () => ({ aspect: 3 / 2 })), g.content, { gap: g.gap, captionHeight: 0 });
    expect(landscapes[0].rows).toEqual([1, 1]);
    const portraits = planPages(Array.from({ length: 4 }, () => ({ aspect: 3 / 4 })), g.content, { gap: g.gap, captionHeight: 0 });
    expect(portraits[0].rows.every((n) => n >= 2)).toBe(true);
  });

  it("gives an extreme shape a page of its own, whole", () => {
    const g = pageGeometry("a5-portrait", false);
    const pages = planPages([{ aspect: 40 }], g.content, { gap: g.gap, captionHeight: 0 });
    expect(pages).toHaveLength(1);
    expect(inside(pages[0].slots[0], g.content)).toBe(true);
    expect(fitInside(2, { x: 0, y: 0, w: 100, h: 100 })).toEqual({ x: 0, y: 25, w: 100, h: 50 });
  });

  it("asks about 300 dpi of the photo at its printed size", () => {
    // A full A4 width (210 mm) at 300 dpi is about 2480 pixels.
    expect(printPixels(A4.w)).toBe(2481);
  });
});

describe("book options", () => {
  it("fills the defaults and refuses what it doesn't know", () => {
    const res = parseBookOptions({}, "fr");
    expect(res).toEqual({ ok: true, value: { scope: "visible", moments: [], format: "a4-portrait", bleed: false, captions: false, guestbook: false, coverPhotoId: null, locale: "fr" } });
    expect(parseBookOptions({ format: "letter" }, "en").ok).toBe(false);
    expect(parseBookOptions({ scope: "hidden" }, "en").ok).toBe(false);
    expect(parseBookOptions({ moments: ["../x"] }, "en").ok).toBe(false);
    expect(parseBookOptions({ coverPhotoId: "x" }, "en").ok).toBe(false);
    expect(parseBookOptions({ moments: ["abcd2345", "none", "abcd2345"], bleed: true, locale: "de" }, "en")).toMatchObject({ ok: true, value: { moments: ["abcd2345", "none"], bleed: true, locale: "de" } });
    expect(readBookOptions("{broken").format).toBe("a4-portrait");
  });
});
