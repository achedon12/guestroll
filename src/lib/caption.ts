/**
 * A guest's caption on a photo: one line of plain text. Shared by the browser
 * (the counter counts what the server will count) and the server (which
 * enforces it). Never rendered as HTML: React escapes it, and links stay text.
 */

/** In code points, after normalization: an emoji counts as one, whatever its UTF-16 length. */
export const CAPTION_MAX = 140;

// A raw text this long is a script, not a guest: refused before any work on it.
const RAW_MAX = CAPTION_MAX * 16;

// C0 and C1 controls, DEL, the BOM, and the bidirectional controls (embeddings,
// overrides, isolates, marks): they can reorder what the hosts read, "gpj.exe".
// Then what draws nothing: zero-width space, word joiner and invisible operators,
// the Mongolian vowel separator, interlinear annotation marks, the Hangul fillers
// and the blank braille cell. Zero-width joiners (emoji sequences) and non-joiners
// (Persian, Indic scripts) stay.
const INVISIBLE =
  /[\u0000-\u0008\u000e-\u001f\u007f-\u0084\u0086-\u009f\u061c\u115f\u1160\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\u2800\u3164\ufeff\uffa0\ufff9-\ufffb]/g;
// Tag characters draw nothing, except inside a subdivision flag (a black flag,
// tags, a cancel tag): those flags stay, every other tag goes.
const TAGS = /(\u{1f3f4}[\u{e0020}-\u{e007e}]+\u{e007f})|[\u{e0000}-\u{e007f}]/gu;
// Every line break and tab becomes a space: a caption is one line.
const BREAKS = /[\t\n\u000b\u000c\r\u0085\u2028\u2029]/g;
// Half a surrogate pair is not a character: SQLite and JSON would each mangle it their way.
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
// Stacked accents ("Zalgo" text) spill over the lines around: three marks per
// character at most, enough for any language and for emoji keycaps.
const STACKED_MARKS = /(\p{M}{3})\p{M}+/gu;
// Something a reader can see: a letter, a digit, punctuation or a symbol (emoji are symbols).
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** Length in code points. */
export const captionLength = (text: string): number => [...text].length;

/**
 * The caption as stored: invisible characters dropped, stacked accents capped,
 * whitespace collapsed, trimmed, then NFC (last, so nothing removed afterwards
 * can leave it unnormalized). Nothing visible left is null.
 */
export function normalizeCaption(text: string): string | null {
  const clean = text
    .replace(LONE_SURROGATE, "")
    .replace(BREAKS, " ")
    .replace(INVISIBLE, "")
    .replace(TAGS, (_, flag: string | undefined) => flag ?? "")
    .replace(STACKED_MARKS, "$1")
    .replace(/\s+/gu, " ")
    .trim()
    .normalize("NFC");
  return VISIBLE.test(clean) ? clean : null;
}

export type CaptionInput = { ok: true; caption: string | null } | { ok: false; error: "invalid" | "too_long" };

/** A caption sent by a client: a string (empty clears it) or null. Anything else is refused. */
export function parseCaption(value: unknown): CaptionInput {
  if (value === null) return { ok: true, caption: null };
  if (typeof value !== "string") return { ok: false, error: "invalid" };
  if (value.length > RAW_MAX) return { ok: false, error: "too_long" };
  const caption = normalizeCaption(value);
  if (caption !== null && captionLength(caption) > CAPTION_MAX) return { ok: false, error: "too_long" };
  return { ok: true, caption };
}

/** The video upload carries it in a header (the body is the file): UTF-8, percent-encoded. */
export const CAPTION_HEADER = "X-Caption";

export function encodeCaptionHeader(caption: string): string {
  return encodeURIComponent(caption);
}

/** Null when the header is absent; `invalid` for a broken encoding. */
export function decodeCaptionHeader(value: string | null): CaptionInput {
  if (value === null) return { ok: true, caption: null };
  if (value.length > RAW_MAX * 9) return { ok: false, error: "too_long" };
  // What encodeURIComponent writes, nothing else: raw UTF-8 in a header reaches
  // the server read as Latin-1, garbled.
  if (!/^[A-Za-z0-9%\-_.!~*'()]*$/.test(value)) return { ok: false, error: "invalid" };
  try {
    return parseCaption(decodeURIComponent(value));
  } catch {
    return { ok: false, error: "invalid" };
  }
}
