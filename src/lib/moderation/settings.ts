/**
 * The automatic moderation of one event: for each check, `off`, `flag` (the
 * photo shows under "To review", for the hosts only) or `hold` (also set aside
 * as pending until they decide). Never a deletion, never shown to guests.
 *
 * The defaults keep what every event had before: blurry photos and duplicates
 * flagged (the hints the album already showed), exposure and pocket shots
 * flagged too (hosts-only hints as well), nothing held, and the nudity check
 * off: it runs a model, so the hosts turn it on.
 */
export const MODERATION_CHECKS = ["blurry", "exposure", "pocket", "duplicate", "nudity"] as const;
export type ModerationCheck = (typeof MODERATION_CHECKS)[number];

export const MODERATION_LEVELS = ["off", "flag", "hold"] as const;
export type ModerationLevel = (typeof MODERATION_LEVELS)[number];

export type AutoModeration = Record<ModerationCheck, ModerationLevel>;

export const DEFAULT_AUTO_MODERATION: AutoModeration = { blurry: "flag", exposure: "flag", pocket: "flag", duplicate: "flag", nudity: "off" };

/**
 * Why a photo is listed under "To review". `dark` and `bright` both come from
 * the `exposure` check; the others from the check of the same name.
 */
export const REVIEW_REASONS = ["nudity", "pocket", "blurry", "dark", "bright", "duplicate"] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];

export function checkOf(reason: ReviewReason): ModerationCheck {
  return reason === "dark" || reason === "bright" ? "exposure" : reason;
}

/** Keeps the known checks with a known level; anything else falls back to its default. */
export function parseAutoModeration(value: unknown): AutoModeration {
  const src = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const out = { ...DEFAULT_AUTO_MODERATION };
  for (const check of MODERATION_CHECKS) {
    const level = src[check];
    if (typeof level === "string" && (MODERATION_LEVELS as readonly string[]).includes(level)) out[check] = level as ModerationLevel;
  }
  return out;
}

/** The stored column (JSON), as `parseAutoModeration` reads it; unreadable JSON gives the defaults. */
export function readAutoModeration(json: string | null | undefined): AutoModeration {
  if (!json) return { ...DEFAULT_AUTO_MODERATION };
  try {
    return parseAutoModeration(JSON.parse(json));
  } catch {
    return { ...DEFAULT_AUTO_MODERATION };
  }
}

/** Whether a body's value is a valid setting: an object whose known keys hold known levels. */
export function isAutoModerationInput(value: unknown): value is Partial<AutoModeration> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, level]) => (MODERATION_CHECKS as readonly string[]).includes(key) && typeof level === "string" && (MODERATION_LEVELS as readonly string[]).includes(level));
}
