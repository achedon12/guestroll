import { describe, expect, it } from "vitest";
import { applyFilter, fitTextSize, frameDate, frameDraws, frameLayout, framePlan, FILTERS } from "@/lib/effects";

const pixel = (r: number, g: number, b: number) => new Uint8ClampedArray([r, g, b, 255]);

describe("filters", () => {
  it("leave the photo alone with none, and never touch alpha", () => {
    for (const f of FILTERS) {
      const p = pixel(200, 120, 40);
      applyFilter(p, f);
      expect(p[3]).toBe(255);
      if (f === "none") expect([...p]).toEqual([200, 120, 40, 255]);
    }
  });

  it("black & white is grey, warm is warmer, vivid is more saturated", () => {
    const bw = pixel(200, 120, 40);
    applyFilter(bw, "bw");
    expect(bw[0]).toBe(bw[1]);
    expect(bw[1]).toBe(bw[2]);

    const warm = pixel(120, 120, 120);
    applyFilter(warm, "warm");
    expect(warm[0]).toBeGreaterThan(warm[2]);

    const vivid = pixel(150, 120, 100);
    applyFilter(vivid, "vivid");
    expect(vivid[0] - vivid[2]).toBeGreaterThan(50);
  });

  it("vintage lifts the blacks", () => {
    const black = pixel(0, 0, 0);
    applyFilter(black, "vintage");
    expect(Math.min(black[0], black[1], black[2])).toBeGreaterThan(10);
  });
});

describe("frames", () => {
  it("add a deeper bottom for the caption, sized on the short side", () => {
    const print = frameLayout("print", 1000, 800);
    expect(print).toMatchObject({ x: 44, y: 44, width: 1088, height: 1004, captionHeight: 160 });
    expect(frameLayout("none", 1000, 800)).toEqual({ width: 1000, height: 800, x: 0, y: 0, captionHeight: 0 });
    expect(frameLayout("stamp", 1000, 800).width).toBe(1000);
  });
});

describe("the frame's plan, drawn by the server and the booth's screen alike", () => {
  const look = { name: "Julie & Thomas", date: "20 June 2026", accent: "#2a6df4", ink: "#ffffff", logo: false };

  it("puts the name then the date in the print's bottom band, centered, on white", () => {
    const plan = framePlan("print", 1000, 800, look);
    expect(plan).toMatchObject({ x: 44, y: 44, width: 1088, height: 1004, captionHeight: 160, background: "#ffffff", ink: "#1a1b1d", logo: null });
    // The band starts under the photo (44 + 800) and is 160 px deep.
    expect(plan.texts).toEqual([
      { text: "Julie & Thomas", size: 45, weight: 700, alpha: 1, align: "center", x: 544, y: expect.closeTo(844 + 64) },
      { text: "20 June 2026", size: 24, weight: 500, alpha: 0.6, align: "center", x: 544, y: expect.closeTo(844 + 115.2) },
    ]);
    expect(plan.maxTextWidth).toBe(1000);
    // Without a date, the name sits in the middle of the band.
    expect(framePlan("print", 1000, 800, { ...look, date: "" }).texts).toEqual([expect.objectContaining({ y: expect.closeTo(844 + 80) })]);
  });

  it("writes one line on the event color for a border, in the ink that reads on it", () => {
    const plan = framePlan("border", 1000, 800, look);
    expect(plan).toMatchObject({ background: "#2a6df4", ink: "#ffffff", captionHeight: 72, x: 28 });
    expect(plan.texts).toEqual([{ text: "Julie & Thomas, 20 June 2026", size: 30, weight: 700, alpha: 1, align: "left", x: 28, y: 28 + 800 + 36 }]);
  });

  it("keeps the logo in the band, beside the words, never taller than the band", () => {
    const plan = framePlan("print", 1000, 800, { ...look, logo: true });
    expect(plan.logo).toEqual({ x: 1088 - 44 - 80, y: 844 + 40, size: 80 });
    expect(plan.maxTextWidth).toBeCloseTo(1000 - 160 * 1.2);
  });

  it("stamps the logo inside the photo's corner, with nothing written", () => {
    const plan = framePlan("stamp", 1000, 800, { ...look, logo: true });
    expect(plan).toMatchObject({ width: 1000, height: 800, texts: [], logo: { x: 1000 - 128 - 32, y: 800 - 128 - 32, size: 128 } });
    expect(framePlan("stamp", 1000, 800, look).logo).toBeNull();
  });

  it("knows when a frame leaves the photo as it is", () => {
    expect(frameDraws("none", true)).toBe(false);
    expect(frameDraws("stamp", false)).toBe(false);
    expect(frameDraws("stamp", true)).toBe(true);
    expect(frameDraws("print", false)).toBe(true);
    expect(frameDraws("border", false)).toBe(true);
  });

  it("writes the date in the guest's language, and nothing without one", () => {
    expect(frameDate("2026-06-20", "fr")).toBe("20 juin 2026");
    expect(frameDate("2026-06-20", "en")).toBe("June 20, 2026");
    expect(frameDate(null, "fr")).toBe("");
  });

  it("shrinks a line step by step until it fits, down to 10 px", async () => {
    // 10 px of width per px of font size.
    expect(await fitTextSize(50, 1000, (px) => px * 10)).toBe(50);
    expect(await fitTextSize(50, 300, (px) => px * 10)).toBe(28);
    expect(await fitTextSize(50, 1, (px) => px * 10)).toBe(10);
  });
});
