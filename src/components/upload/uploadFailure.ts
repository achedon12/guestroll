/**
 * Refusals the hosts can lift: they reopen uploads, push the closing time back
 * or raise the per-guest limit. A photo taken offline with the in-page camera
 * may exist nowhere else, so the saved copy stays on the phone (it expires on
 * its own after a week, see pendingStore) instead of being thrown away.
 */
const HELD = new Set(["uploads_closed", "quota_reached"]);

export const isHeld = (code: string | undefined): boolean => code !== undefined && HELD.has(code);

/**
 * A held file goes again on its own when the guest opens the page (the saved
 * copy is resumed) or comes back to it, at most this often: never in a loop.
 */
export const HELD_RETRY_MS = 60_000;

/** Whether held files may be tried again now, `last` being when one was last refused (0: never). */
export const heldRetryDue = (last: number, now: number): boolean => now - last >= HELD_RETRY_MS;
