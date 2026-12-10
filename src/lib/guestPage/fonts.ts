/**
 * The few typefaces a host can give their guest page. All under the SIL Open
 * Font License 1.1 (their license sits next to each file, in public/fonts/page/),
 * taken from Fontsource and served by the app itself: no font service is ever
 * called, from the server or from a guest's phone.
 *
 * Only the Latin and Latin Extended subsets ship (every language of the app).
 * A page declares the faces it uses and nothing else, and a browser only
 * downloads a face once text on the page needs it: an event without a custom
 * font loads no font of this list.
 */

export const FONT_IDS = ["playfair", "cormorant", "fraunces", "lora", "great-vibes", "pacifico", "nunito", "josefin"] as const;
export type FontId = (typeof FONT_IDS)[number];

export interface PageFont {
  /** What the host reads in the picker. Typeface names aren't translated. */
  name: string;
  /** The family name pages declare: prefixed, so it can't collide with a font installed on the phone. */
  family: string;
  fallback: string;
  /** `min max` of a variable font, a single weight otherwise. */
  weights: string;
  /** Weight for titles: script faces have one, a bold title in them would be faked by the browser. */
  headingWeight: number;
  /** Readable in paragraphs: script faces are for titles only. */
  body: boolean;
  /** Letter spacing for titles, in em: the app's own titles are set tight, these mostly aren't. */
  tracking: number;
}

export const FONTS: Record<FontId, PageFont> = {
  playfair: { name: "Playfair Display", family: "GR Playfair Display", fallback: "Georgia, serif", weights: "400 900", headingWeight: 700, body: false, tracking: -0.01 },
  cormorant: { name: "Cormorant Garamond", family: "GR Cormorant Garamond", fallback: "Garamond, Georgia, serif", weights: "300 700", headingWeight: 600, body: true, tracking: 0 },
  fraunces: { name: "Fraunces", family: "GR Fraunces", fallback: "Georgia, serif", weights: "100 900", headingWeight: 700, body: true, tracking: -0.01 },
  lora: { name: "Lora", family: "GR Lora", fallback: "Georgia, serif", weights: "400 700", headingWeight: 700, body: true, tracking: 0 },
  "great-vibes": { name: "Great Vibes", family: "GR Great Vibes", fallback: "cursive", weights: "400", headingWeight: 400, body: false, tracking: 0 },
  pacifico: { name: "Pacifico", family: "GR Pacifico", fallback: "cursive", weights: "400", headingWeight: 400, body: false, tracking: 0 },
  nunito: { name: "Nunito", family: "GR Nunito", fallback: "ui-rounded, system-ui, sans-serif", weights: "200 1000", headingWeight: 800, body: true, tracking: -0.01 },
  josefin: { name: "Josefin Sans", family: "GR Josefin Sans", fallback: "system-ui, sans-serif", weights: "100 700", headingWeight: 600, body: true, tracking: 0.02 },
};

export const BODY_FONT_IDS = FONT_IDS.filter((id) => FONTS[id].body);

export const isFontId = (value: unknown): value is FontId => (FONT_IDS as readonly unknown[]).includes(value);

// Fontsource's ranges: Latin first (what every language of the app needs), then
// the extended range, fetched only when a name or a word uses one of its letters.
const LATIN = "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const LATIN_EXT =
  "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";

/** Versioned names, served with a year-long cache (next.config.ts): a new file gets a new name. */
export const fontFile = (id: FontId, subset: "latin" | "latin-ext") => `/fonts/page/${id}-${subset}.v1.woff2`;

export const fontStack = (id: FontId) => `"${FONTS[id].family}", ${FONTS[id].fallback}`;

/** The `@font-face` rules for these fonts only, deduplicated. */
export function fontFaceCss(ids: readonly (FontId | null | undefined)[]): string {
  const unique = [...new Set(ids.filter(isFontId))];
  return unique
    .flatMap((id) =>
      (["latin-ext", "latin"] as const).map(
        (subset) =>
          `@font-face{font-family:"${FONTS[id].family}";font-style:normal;font-display:swap;font-weight:${FONTS[id].weights};src:url(${fontFile(id, subset)}) format("woff2");unicode-range:${subset === "latin" ? LATIN : LATIN_EXT}}`,
      ),
    )
    .join("");
}
