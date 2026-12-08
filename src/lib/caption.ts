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
// Zero-width joiners stay: emoji sequences need them.
const INVISIBLE = /[\u0000-\u0008\u000e-\u001f\u007f-\u0084\u0086-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
// Every line break and tab becomes a space: a caption is one line.
const BREAKS = /[\t\n\u000b\u000c\r\u0085\u2028\u2029]/g;
// Half a surrogate pair is not a character: SQLite and JSON would each mangle it their way.
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

/** Length in code points. */
export const captionLength = (text: string): number => [...text].length;

/** The caption as stored: NFC, invisible controls dropped, whitespace collapsed, trimmed. Empty is null. */
export function normalizeCaption(text: string): string | null {
  const clean = text
    .normalize("NFC")
    .replace(LONE_SURROGATE, "")
    .replace(BREAKS, " ")
    .replace(INVISIBLE, "")
    .replace(/\s+/gu, " ")
    .trim();
  return clean || null;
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
  try {
    return parseCaption(decodeURIComponent(value));
  } catch {
    return { ok: false, error: "invalid" };
  }
}
