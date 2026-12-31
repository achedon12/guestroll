import { describe, expect, it } from "vitest";
import { contrastRatio, inkContrast, readableButton } from "@/lib/color";

/** Hue in degrees. */
function hue(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

describe("inkContrast", () => {
  it("is the better of dark and white text on the colour", () => {
    expect(inkContrast("#ffffff")).toBeCloseTo(contrastRatio("#1a1b1d", "#ffffff"), 5);
    expect(inkContrast("#000000")).toBeCloseTo(21, 5);
  });

  it("passes pale and dark accents, and the default one", () => {
    for (const accent of ["#ffc72c", "#ffe4ec", "#fff59d", "#1b4332", "#0b3d91"]) expect(inkContrast(accent), accent).toBeGreaterThanOrEqual(4.5);
  });

  it("falls under 4.5 on mid-tones, where neither text is readable enough", () => {
    for (const accent of ["#e0457b", "#7f7f7f"]) expect(inkContrast(accent), accent).toBeLessThan(4.5);
  });
});

describe("the darker shade offered for a hard to read accent", () => {
  it("is readable and keeps the hue", () => {
    for (const accent of ["#e0457b", "#d9485f", "#a855f7", "#c2571a"]) {
      const { background } = readableButton(accent);
      expect(inkContrast(background), accent).toBeGreaterThanOrEqual(4.5);
      expect(Math.abs(hue(background) - hue(accent)), accent).toBeLessThan(2);
    }
  });
});
