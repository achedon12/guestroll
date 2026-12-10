// Shared by server and browser code: no env reads, no Node imports here.
import { LOCALES, type Locale } from "@/lib/constants";
import { NO_MOMENT } from "@/lib/moments";
import { BOOK_FORMATS, type BookFormat } from "./layout";

export const BOOK_SCOPES = ["visible", "favorites", "souvenir"] as const;
export type BookScope = (typeof BOOK_SCOPES)[number];

/** What the hosts chose for one photo book. */
export interface BookOptions {
  /** Every published photo, the hosts' favorites, or the souvenir album. Videos never. */
  scope: BookScope;
  /** Moment ids to keep (`none`: the photos of no moment); empty keeps them all. */
  moments: string[];
  format: BookFormat;
  /** 3 mm around every page, for a printer that prints to the edge. */
  bleed: boolean;
  /** Who took each photo, and its caption when guests could read it. */
  captions: boolean;
  /** The guestbook's written messages, after the photos. */
  guestbook: boolean;
  /** The cover's photo; null takes the first favorite, or the first photo. */
  coverPhotoId: string | null;
  /** The language of the book's few words (dates, "Guestbook"). */
  locale: Locale;
}

const MOMENT_ID = /^[a-z0-9]{8}$/;
const PHOTO_ID = /^[0-9a-f-]{36}$/;

/** Validates what the admin sends; unknown fields are ignored, missing ones take their default. */
export function parseBookOptions(value: unknown, fallbackLocale: Locale): { ok: true; value: BookOptions } | { ok: false; error: string } {
  const v = (value ?? {}) as Record<string, unknown>;
  const scope = v.scope ?? "visible";
  if (!BOOK_SCOPES.includes(scope as BookScope)) return { ok: false, error: "scope" };
  const format = v.format ?? "a4-portrait";
  if (!BOOK_FORMATS.includes(format as BookFormat)) return { ok: false, error: "format" };
  const moments = v.moments ?? [];
  if (!Array.isArray(moments) || moments.length > 30 || !moments.every((m) => typeof m === "string" && (m === NO_MOMENT || MOMENT_ID.test(m)))) return { ok: false, error: "moments" };
  const cover = v.coverPhotoId ?? null;
  if (cover !== null && !(typeof cover === "string" && PHOTO_ID.test(cover))) return { ok: false, error: "coverPhotoId" };
  const locale = LOCALES.includes(v.locale as Locale) ? (v.locale as Locale) : fallbackLocale;
  return {
    ok: true,
    value: {
      scope: scope as BookScope,
      moments: [...new Set(moments as string[])],
      format: format as BookFormat,
      bleed: v.bleed === true,
      captions: v.captions === true,
      guestbook: v.guestbook === true,
      coverPhotoId: cover as string | null,
      locale,
    },
  };
}

/** Reads stored options; a row from an older version falls back on the defaults. */
export function readBookOptions(json: string): BookOptions {
  let value: unknown = {};
  try {
    value = JSON.parse(json);
  } catch {}
  const parsed = parseBookOptions(value, "en");
  return parsed.ok ? parsed.value : (parseBookOptions({}, "en") as { ok: true; value: BookOptions }).value;
}
