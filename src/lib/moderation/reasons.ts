import { BRIGHT_ABOVE, DARK_BELOW, DUPLICATE_DISTANCE, UNIFORM_BELOW } from "@/lib/images/analysis";
import { checkOf, type AutoModeration, type ModerationLevel, type ReviewReason } from "./settings";

/**
 * Nudity probability (percent, see lib/moderation/nudity.ts) from which a photo
 * is flagged. The model is right about 9 times out of 10 on its authors' test
 * set: under this, a flag would mostly be swimwear and bare shoulders.
 */
export const NUDITY_FLAG_AT = 60;

/** What the analysis measured on one photo (the `photos` columns), null where it didn't. */
export interface PhotoMetrics {
  sharpness: number | null;
  brightness: number | null;
  contrast: number | null;
  nudity: number | null;
  /** Bits apart from the closest photo of its group still open, null outside one (see lib/moderation/groups.ts). */
  duplicateDistance: number | null;
}

export interface Flag {
  reason: ReviewReason;
  /** 0.5 (just past the threshold) to 1 (as clear as it gets). */
  confidence: number;
}

/** From 0.5 at the threshold to 1 at `far` from it, linearly. */
function past(value: number, threshold: number, far: number): number {
  const share = Math.min(Math.max((value - threshold) / (far - threshold), 0), 1);
  return Math.round((0.5 + share / 2) * 100) / 100;
}

/**
 * Why this photo would show under "To review", most certain first: only the
 * checks the event has on. A nearly uniform frame is a pocket shot, not also
 * blurry, dark or bright: one reason says it better than four.
 */
export function photoFlags(m: PhotoMetrics, settings: AutoModeration, blurryBelow: number): Flag[] {
  const on = (reason: ReviewReason) => settings[checkOf(reason)] !== "off";
  const flags: Flag[] = [];
  if (on("nudity") && m.nudity !== null && m.nudity >= NUDITY_FLAG_AT) flags.push({ reason: "nudity", confidence: Math.round(m.nudity) / 100 });
  const uniform = m.contrast !== null && m.brightness !== null && m.brightness >= 0 && m.contrast < UNIFORM_BELOW;
  if (uniform) {
    if (on("pocket")) flags.push({ reason: "pocket", confidence: past(-m.contrast!, -UNIFORM_BELOW, 0) });
  } else {
    if (on("blurry") && m.sharpness !== null && m.sharpness < blurryBelow) flags.push({ reason: "blurry", confidence: past(-m.sharpness, -blurryBelow, 0) });
    if (on("dark") && m.brightness !== null && m.brightness >= 0 && m.brightness < DARK_BELOW) flags.push({ reason: "dark", confidence: past(-m.brightness, -DARK_BELOW, 0) });
    if (on("bright") && m.brightness !== null && m.brightness > BRIGHT_ABOVE) flags.push({ reason: "bright", confidence: past(m.brightness, BRIGHT_ABOVE, 255) });
  }
  if (on("duplicate") && m.duplicateDistance !== null) flags.push({ reason: "duplicate", confidence: past(-m.duplicateDistance, -(DUPLICATE_DISTANCE + 1), 0) });
  return flags.sort((a, b) => b.confidence - a.confidence);
}

/** The level that applies to these flags: `hold` if any of their checks holds. */
export function levelFor(flags: readonly Flag[], settings: AutoModeration): ModerationLevel {
  if (flags.some((f) => settings[checkOf(f.reason)] === "hold")) return "hold";
  return flags.length ? "flag" : "off";
}
