// Shared by server and browser code: no env reads, no Node imports here.
export const LOCALES = ["en", "fr", "it", "es", "de", "pt", "nl", "zh-TW"] as const;
export type Locale = (typeof LOCALES)[number];

export const CAPTURE_MODES = ["camera", "picker", "both"] as const;
export type CaptureMode = (typeof CAPTURE_MODES)[number];

/** The most ids one bulk request (photos or guestbook) may carry; the admin sends more in chunks. */
export const BULK_CHUNK = 500;
/** "Select all" across pages takes at most this many photo ids. */
export const SELECT_MAX = 5000;

/** The photo filter's `?spot=` value for photos sent from no place (the main code, a deleted place). */
export const NO_SPOT = "none";

/** An event's storage limit, in MB (see lib/eventStorage.ts): 10 TB at most. */
export const MAX_STORAGE_MB = 10_000_000;

/** A megabyte as the admin shows sizes (see lib/format.ts). */
export const MB = 1024 * 1024;
