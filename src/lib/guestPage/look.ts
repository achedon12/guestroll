// Shared by the guest pages (server) and the admin's live preview (browser).
import type { Locale } from "@/lib/constants";
import { PAGE_IMAGE_FORMATS } from "./formats";
import { fontFaceCss, fontFile, FONTS, fontStack } from "./fonts";
import { pageText, type GuestPageStyle, type ImageKind, type PageImage, type TextField } from "./style";
import { pageVeil, wallVeil } from "./veil";

export interface LookImage {
  /** One `srcset` per format, AVIF first: the browser takes the first it can show. */
  sources: { type: string; srcSet: string }[];
  src: string;
  width: number;
  height: number;
}

/** Everything a page needs to wear the hosts' style, computed once on the server. */
export interface PageLook {
  /** Classes for the page's wrapper (see globals.css, "custom guest page"). */
  className: string;
  /** CSS variables for the same wrapper. */
  vars: Record<string, string>;
  /** The `@font-face` rules of the fonts in use, nothing else. */
  fontCss: string;
  /** The title font's main file, worth preloading: the title is the first thing on screen. */
  preloadFont: string | null;
  align: GuestPageStyle["align"];
  texts: Partial<Record<TextField, string>>;
  /** The picture, behind the page or above the title. */
  image: (LookImage & { mode: GuestPageStyle["imageMode"]; position: string }) | null;
  card: LookImage | null;
}

/** `base`: the route the pictures are read through (the event's link or a gallery link's); null shows none. */
export function lookImage(image: PageImage | null, base: string | null, kind: ImageKind): LookImage | null {
  if (!image || !base) return null;
  const url = (width: number, format: string) => `${base}/${kind}.${width}.${format}?v=${image.version}`;
  const srcSet = (format: string) => image.widths.map((w) => `${url(w, format)} ${Math.min(w, image.width)}w`).join(", ");
  return {
    sources: PAGE_IMAGE_FORMATS.map((format) => ({ type: `image/${format}`, srcSet: srcSet(format) })),
    src: url(image.widths[Math.min(1, image.widths.length - 1)], "webp"),
    width: image.width,
    height: image.height,
  };
}

/**
 * The look of a page in a language, or null when the hosts' page is off (the
 * page then renders exactly as it always did). `force` computes it anyway: the
 * admin previews a page before turning it on.
 */
export function pageLook(style: GuestPageStyle, locale: Locale, imageBase: string | null, { force = false } = {}): PageLook | null {
  if (!style.enabled && !force) return null;
  const classes = ["gp-root"];
  const vars: Record<string, string> = {};
  if (style.headingFont) {
    const font = FONTS[style.headingFont];
    classes.push("gp-head");
    vars["--gp-heading"] = fontStack(style.headingFont);
    vars["--gp-heading-weight"] = String(font.headingWeight);
    vars["--gp-heading-tracking"] = `${font.tracking}em`;
  }
  if (style.bodyFont) {
    classes.push("gp-body");
    vars["--gp-body"] = fontStack(style.bodyFont);
  }
  const image = lookImage(style.image, imageBase, "image");
  if (image && style.image && style.imageMode === "background") {
    const veil = pageVeil(style.image.tones);
    vars["--gp-veil-light"] = String(veil.light);
    vars["--gp-veil-dark"] = String(veil.dark);
  }
  const texts: PageLook["texts"] = {};
  for (const field of ["title", "subtitle", "welcome", "button", "cardAlt"] as const) {
    const text = pageText(style, locale, field);
    if (text) texts[field] = text;
  }
  return {
    className: classes.join(" "),
    vars,
    fontCss: fontFaceCss([style.headingFont, style.bodyFont]),
    preloadFont: style.headingFont ? fontFile(style.headingFont, "latin") : null,
    align: style.align,
    texts,
    image: image ? { ...image, mode: style.imageMode, position: `${style.focusX}% ${style.focusY}%` } : null,
    card: lookImage(style.card, imageBase, "card"),
  };
}

/** The live wall's share of the look, when the hosts asked for it: the title font, the picture under a dark veil. */
export function wallLook(style: GuestPageStyle, imageBase: string): { fontCss: string; vars: Record<string, string>; className: string; image: (LookImage & { position: string; veil: number }) | null } | null {
  if (!style.enabled || !style.onWall) return null;
  const look = pageLook(style, "en", null)!;
  const image = lookImage(style.image, imageBase, "image");
  return {
    fontCss: fontFaceCss([style.headingFont]),
    vars: Object.fromEntries(Object.entries(look.vars).filter(([key]) => key.startsWith("--gp-heading"))),
    className: look.className.replace(" gp-body", ""),
    image: image && style.image ? { ...image, position: `${style.focusX}% ${style.focusY}%`, veil: wallVeil(style.image.tones) } : null,
  };
}
