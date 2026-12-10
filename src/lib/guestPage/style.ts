// Shared by server and browser code (the admin's live preview): no Node imports.
import { LOCALES, type Locale } from "@/lib/constants";
import { isFontId, FONTS, type FontId } from "./fonts";
import type { ImageTones } from "./veil";

/**
 * The hosts' own guest page: a picture (behind the page or above the title),
 * fonts, their words, an invitation card. Stored as JSON on the event, read
 * through `readGuestPage`. Off by default, and off it changes nothing: an event
 * keeps exactly the page it had until its hosts turn this on.
 */

export const TEXT_FIELDS = ["title", "subtitle", "welcome", "button", "cardAlt"] as const;
export type TextField = (typeof TEXT_FIELDS)[number];
export type PageTexts = Partial<Record<TextField, string>>;

/** In characters (code points). `welcome` alone keeps its line breaks. */
export const TEXT_LIMITS: Record<TextField, number> = { title: 80, subtitle: 160, welcome: 600, button: 32, cardAlt: 200 };

/** `all`: every language. A language's own text, when there is one, wins over it. */
export const TEXT_SCOPES = ["all", ...LOCALES] as const;
export type TextScope = (typeof TEXT_SCOPES)[number];

export const PRESETS = ["elegant", "festive", "minimal", "romantic"] as const;
export type Preset = (typeof PRESETS)[number];

export const IMAGE_MODES = ["background", "header"] as const;
export type ImageMode = (typeof IMAGE_MODES)[number];

export const IMAGE_KINDS = ["image", "card"] as const;
/** `image`: the background or header picture. `card`: the invitation shown at the top of the page. */
export type ImageKind = (typeof IMAGE_KINDS)[number];

/** A stored picture: written by the server when the hosts upload one, never taken from a request. */
export interface PageImage {
  /** Epoch ms of the upload: part of every URL, so a new picture is a new URL. */
  version: number;
  width: number;
  height: number;
  /** The widths encoded, ascending (AVIF and WebP each). */
  widths: number[];
  tones: ImageTones;
}

export interface GuestPageStyle {
  enabled: boolean;
  /** The preset the hosts started from, shown as selected while nothing changed it. */
  preset: Preset | null;
  /** Null: the app's own typeface. */
  headingFont: FontId | null;
  bodyFont: FontId | null;
  align: "start" | "center";
  imageMode: ImageMode;
  /** Which point of the picture stays in view when it's cropped, in percent. */
  focusX: number;
  focusY: number;
  image: PageImage | null;
  card: PageImage | null;
  texts: Partial<Record<TextScope, PageTexts>>;
  /** The live wall takes the title font and the picture too. */
  onWall: boolean;
}

export const DEFAULT_GUEST_PAGE: GuestPageStyle = {
  enabled: false,
  preset: null,
  headingFont: null,
  bodyFont: null,
  align: "start",
  imageMode: "background",
  focusX: 50,
  focusY: 50,
  image: null,
  card: null,
  texts: {},
  onWall: false,
};

/** What a preset fills in. Texts and pictures stay the hosts' own. */
export const PRESET_VALUES: Record<Preset, Pick<GuestPageStyle, "headingFont" | "bodyFont" | "align" | "imageMode">> = {
  elegant: { headingFont: "playfair", bodyFont: "lora", align: "center", imageMode: "header" },
  festive: { headingFont: "pacifico", bodyFont: "nunito", align: "center", imageMode: "background" },
  minimal: { headingFont: "josefin", bodyFont: null, align: "start", imageMode: "header" },
  romantic: { headingFont: "great-vibes", bodyFont: "cormorant", align: "center", imageMode: "background" },
};

type PresetFields = Pick<GuestPageStyle, "preset" | "headingFont" | "bodyFont" | "align" | "imageMode">;

export function applyPreset<T extends PresetFields>(style: T, preset: Preset): T {
  return { ...style, ...PRESET_VALUES[preset], preset };
}

/** The preset still describes the style: none of its fields was changed since. */
export function matchesPreset(style: PresetFields): Preset | null {
  if (!style.preset) return null;
  const values = PRESET_VALUES[style.preset];
  return (Object.keys(values) as (keyof typeof values)[]).every((key) => style[key] === values[key]) ? style.preset : null;
}

const length = (s: string) => [...s].length;

/**
 * Plain text: control characters out (line breaks too, except in the welcome
 * message, where runs of blank lines shrink to one), spaces trimmed. Never
 * markup: pages print it as text, and only http(s) addresses become links.
 */
export function cleanText(field: TextField, value: string): string {
  const multiline = field === "welcome";
  const text = value
    .replace(/\r\n?/g, "\n")
    .replace(multiline ? /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/g : /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, multiline ? "" : " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n");
  return multiline ? text.trim() : text.replace(/\s+/g, " ").trim();
}

const clamp = (n: unknown, fallback: number) => (typeof n === "number" && Number.isFinite(n) ? Math.min(Math.max(Math.round(n), 0), 100) : fallback);

function parseTones(value: unknown): ImageTones | null {
  const v = value as Partial<ImageTones> | null;
  const ok = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 255;
  return v && ok(v.dark) && ok(v.light) ? { dark: v.dark!, light: v.light! } : null;
}

function parseImage(value: unknown): PageImage | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  const int = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n > 0;
  const tones = parseTones(v.tones);
  const widths = Array.isArray(v.widths) ? v.widths.filter(int) : [];
  if (!int(v.version) || !int(v.width) || !int(v.height) || !tones || widths.length === 0) return null;
  return { version: v.version as number, width: v.width as number, height: v.height as number, widths: (widths as number[]).sort((a, b) => a - b), tones };
}

/** Texts as stored: cut to their limits rather than refused (see `parseGuestPageInput` for requests). */
function readTexts(value: unknown): GuestPageStyle["texts"] {
  if (typeof value !== "object" || value === null) return {};
  const out: GuestPageStyle["texts"] = {};
  for (const scope of TEXT_SCOPES) {
    const texts = (value as Record<string, unknown>)[scope];
    if (typeof texts !== "object" || texts === null) continue;
    const kept: PageTexts = {};
    for (const field of TEXT_FIELDS) {
      const raw = (texts as Record<string, unknown>)[field];
      if (typeof raw !== "string") continue;
      const text = [...cleanText(field, raw)].slice(0, TEXT_LIMITS[field]).join("").trim();
      if (text) kept[field] = text;
    }
    if (Object.keys(kept).length) out[scope] = kept;
  }
  return out;
}

/** Never throws: unknown or missing values fall back to the defaults. */
export function parseGuestPage(value: unknown): GuestPageStyle {
  const v = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const font = (key: string, body: boolean) => (isFontId(v[key]) && (!body || FONTS[v[key]].body) ? v[key] : null);
  return {
    enabled: v.enabled === true,
    preset: (PRESETS as readonly unknown[]).includes(v.preset) ? (v.preset as Preset) : null,
    headingFont: font("headingFont", false),
    bodyFont: font("bodyFont", true),
    align: v.align === "center" ? "center" : "start",
    imageMode: v.imageMode === "header" ? "header" : "background",
    focusX: clamp(v.focusX, 50),
    focusY: clamp(v.focusY, 50),
    image: parseImage(v.image),
    card: parseImage(v.card),
    texts: readTexts(v.texts),
    onWall: v.onWall === true,
  };
}

export function readGuestPage(json: string | null | undefined): GuestPageStyle {
  try {
    return parseGuestPage(json ? JSON.parse(json) : null);
  } catch {
    return DEFAULT_GUEST_PAGE;
  }
}

/**
 * What the hosts send. Too long a text is refused, not cut: the form keeps
 * them under the limits, so only a crafted request gets here. The pictures are
 * the server's to set (on upload): any sent along are ignored by the caller.
 */
export function parseGuestPageInput(value: unknown): { ok: true; value: Omit<GuestPageStyle, "image" | "card"> } | { ok: false; error: string } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { ok: false, error: "Expected an object" };
  const v = value as Record<string, unknown>;
  if (v.texts !== undefined && (typeof v.texts !== "object" || v.texts === null || Array.isArray(v.texts))) return { ok: false, error: "texts: expected an object" };
  for (const [scope, texts] of Object.entries((v.texts ?? {}) as Record<string, unknown>)) {
    if (!(TEXT_SCOPES as readonly string[]).includes(scope)) return { ok: false, error: `texts: unknown language ${JSON.stringify(scope).slice(0, 12)}` };
    if (typeof texts !== "object" || texts === null || Array.isArray(texts)) return { ok: false, error: `texts.${scope}: expected an object` };
    for (const [field, text] of Object.entries(texts as Record<string, unknown>)) {
      if (!(TEXT_FIELDS as readonly string[]).includes(field)) return { ok: false, error: `texts.${scope}: unknown field` };
      if (typeof text !== "string") return { ok: false, error: `texts.${scope}.${field}: expected a string` };
      if (length(cleanText(field as TextField, text)) > TEXT_LIMITS[field as TextField]) return { ok: false, error: `texts.${scope}.${field}: at most ${TEXT_LIMITS[field as TextField]} characters` };
    }
  }
  for (const key of ["headingFont", "bodyFont"] as const) {
    if (v[key] === null || v[key] === undefined) continue;
    if (!isFontId(v[key]) || (key === "bodyFont" && !FONTS[v[key]].body)) return { ok: false, error: `${key}: unknown font` };
  }
  const { image: _image, card: _card, ...rest } = parseGuestPage(v);
  return { ok: true, value: rest };
}

/** The hosts' text for this field in this language: the language's own, else the one for every language. */
export function pageText(style: Pick<GuestPageStyle, "texts">, locale: Locale, field: TextField): string | undefined {
  return style.texts[locale]?.[field] || style.texts.all?.[field] || undefined;
}

export type TextPart = { text: string } | { href: string; text: string };

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`]+/gi;

/**
 * Splits a text into plain runs and web addresses, the only links a host's
 * text can carry: http(s) only, so no `javascript:` or `data:` ever reaches an
 * href. A sentence's closing punctuation stays out of the address.
 */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    let url = match[0];
    const unbalanced = (s: string) => s.split(")").length > s.split("(").length;
    // A closing parenthesis stays when the address opened one (Wikipedia's "Lyon_(France)").
    while (/[.,;:!?\]}»”’]$/.test(url) || (url.endsWith(")") && unbalanced(url))) url = url.slice(0, -1);
    let valid = false;
    try {
      valid = ["http:", "https:"].includes(new URL(url).protocol);
    } catch {}
    if (!valid) continue;
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    parts.push({ href: url, text: url });
    last = match.index + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
