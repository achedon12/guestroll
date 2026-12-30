import { contrastRatio } from "@/lib/color";

/**
 * The veil laid over a background picture so the page's text stays readable:
 * the page's own paper color, just opaque enough that every text color of the
 * theme reaches 4.5:1 (WCAG AA) against the picture's worst spot. The darkest
 * spot counts in the light theme (dark text), the brightest in the dark theme.
 *
 * A picture's tones come from the server when it's uploaded (see
 * lib/guestPage/images.ts): the 2nd percentile of each pixel's darkest channel
 * and the 98th of its brightest, so a few stray pixels don't veil a whole page.
 * Blending a lighter channel only lightens the result (and the reverse), so a
 * grey of that value is the worst case for every pixel the bound covers.
 */

export interface ImageTones {
  /** 0–255: the dark end of the picture, as a grey. */
  dark: number;
  /** 0–255: the bright end of the picture, as a grey. */
  light: number;
}

export interface TextColor {
  color: string;
  /** Text drawn with opacity (the wall's dimmed lines). 1 by default. */
  alpha?: number;
}

/**
 * The theme colors of globals.css text sits in: canvas, ink, ink-soft and
 * ink-muted. `ink-faint` is left out: it marks what needn't be read (placeholders, decorations).
 * tests/unit/guestPage.test.ts checks these against globals.css.
 */
export const THEME_TONES = {
  light: { canvas: "#f2f3f0", text: [{ color: "#1a1b1d" }, { color: "#45484c" }, { color: "#63676b" }] },
  dark: { canvas: "#121314", text: [{ color: "#eeefec" }, { color: "#c5c8ca" }, { color: "#9b9fa3" }] },
} satisfies Record<string, { canvas: string; text: TextColor[] }>;

/** The wall: white text on black, its secondary lines at 60 %. */
export const WALL_TONES = { canvas: "#000000", text: [{ color: "#ffffff" }, { color: "#ffffff", alpha: 0.6 }] } satisfies { canvas: string; text: TextColor[] };

/** A little over 4.5: the browser's blending rounds, and the bound is on 8-bit values. */
export const TARGET_CONTRAST = 4.6;

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb: number[]) => `#${rgb.map((c) => Math.round(Math.min(Math.max(c, 0), 255)).toString(16).padStart(2, "0")).join("")}`;
const mix = (top: number[], bottom: number[], alpha: number) => top.map((c, i) => alpha * c + (1 - alpha) * bottom[i]);

/** The worst contrast of these texts on a grey `grey` (0–255) under the canvas at `alpha`. */
export function worstContrast(grey: number, canvas: string, texts: readonly TextColor[], alpha: number): number {
  const background = mix(channels(canvas), [grey, grey, grey], alpha);
  return Math.min(...texts.map(({ color, alpha: a = 1 }) => contrastRatio(toHex(mix(channels(color), background, a)), toHex(background))));
}

/**
 * The lightest veil, in hundredths, that keeps every text at `target` on a grey
 * of `grey`. 1 (the plain canvas) when nothing less does: the canvas itself
 * passes, the theme was built so.
 */
export function veilFor(grey: number, canvas: string, texts: readonly TextColor[], target = TARGET_CONTRAST): number {
  for (let step = 0; step <= 100; step++) {
    if (worstContrast(grey, canvas, texts, step / 100) >= target) return step / 100;
  }
  return 1;
}

/** The veil of each theme for a picture. */
export function pageVeil(tones: ImageTones): { light: number; dark: number } {
  return {
    light: veilFor(tones.dark, THEME_TONES.light.canvas, THEME_TONES.light.text),
    dark: veilFor(tones.light, THEME_TONES.dark.canvas, THEME_TONES.dark.text),
  };
}

/** The wall is always dark: only its bright end counts. */
export const wallVeil = (tones: ImageTones) => veilFor(tones.light, WALL_TONES.canvas, WALL_TONES.text);
