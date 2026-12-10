import "server-only";
import { config } from "@/lib/config";
import { RateLimiter } from "./rateLimit";
import { MemoryBudget } from "./request";

const MINUTE = 60_000;

const globalForLimiters = globalThis as unknown as {
  guestrollLimiters?: ReturnType<typeof create>;
};

function create() {
  return {
    upload: new RateLimiter(config.rateLimit.uploadsPerMinute, MINUTE),
    /**
     * A guest id is just a cookie: a script without a cookie jar gets a fresh
     * per-guest budget on every request. These two don't reset that way. Per
     * address only behind a trusted proxy (otherwise every client is "direct"),
     * and generous, since a whole party shares the venue's Wi-Fi.
     */
    uploadPerEvent: new RateLimiter(
      config.rateLimit.uploadsPerMinute * 10,
      MINUTE,
    ),
    uploadPerIp: new RateLimiter(config.rateLimit.uploadsPerMinute * 4, MINUTE),
    /**
     * Wrong passwords per address and sign-in (email, or the username of an
     * account without one; trimmed, lowercase). A success only clears its own
     * key: clearing the whole address let anyone with an account (or the demo's
     * published one) reset the budget between guesses at the owner's password.
     */
    login: new RateLimiter(config.rateLimit.loginPerMinute, MINUTE),
    /**
     * Every attempt from one address, successes included: never reset. Only for a
     * real address (behind TRUST_PROXY): without it every client is "direct", and
     * one script would lock every admin out. No per-account ceiling either, for
     * the same reason: anyone could lock a known account out from anywhere.
     */
    loginPerIp: new RateLimiter(config.rateLimit.loginPerMinute * 6, MINUTE),
    /**
     * Wrong passwords per address, whatever the email, everywhere (also
     * "direct"): without it, guesses spread over many emails had no ceiling.
     * Deliberate trade-off, as for access codes: without TRUST_PROXY, someone
     * flooding wrong passwords can make admins wait up to a minute.
     */
    loginFailures: new RateLimiter(config.rateLimit.loginPerMinute * 6, MINUTE),
    // Second step, per account: six digits are guessable without a ceiling.
    twoFactor: new RateLimiter(5, MINUTE),
    // Setting it up or off from the settings, per account: its own budget, so a
    // fumbled setup doesn't lock the next sign-in.
    twoFactorSettings: new RateLimiter(10, MINUTE),
    /**
     * Confirmation links for a new sign-in address, per account: each one is
     * an email to an address the account typed, and one to its current one.
     */
    emailConfirm: new RateLimiter(5, 60 * MINUTE),
    unlock: new RateLimiter(config.rateLimit.unlockPerMinute, MINUTE),
    /**
     * Wrong codes per event, across all clients, so rotating cookies or IPs
     * doesn't reset it. Deliberate trade-off: someone flooding wrong codes can
     * delay real guests by up to a minute at a time, but can never brute-force
     * a 6+ character code (see docs/security.md).
     */
    unlockFailures: new RateLimiter(
      config.rateLimit.unlockPerMinute * 3,
      MINUTE,
    ),
    // Same pair for gallery-link passwords, per link.
    shareUnlock: new RateLimiter(config.rateLimit.unlockPerMinute, MINUTE),
    shareFailures: new RateLimiter(
      config.rateLimit.unlockPerMinute * 3,
      MINUTE,
    ),
    // Guestbook: a handful of messages per minute is plenty for one guest.
    message: new RateLimiter(10, MINUTE),
    messagePerEvent: new RateLimiter(60, MINUTE),
    messagePerIp: new RateLimiter(30, MINUTE),
    // Hearts: a guest scrolling the album taps fast, but not a hundred a minute.
    // The event and address ceilings stop a script that joins again and again
    // (a fresh guest id each time) from inflating the counts.
    reaction: new RateLimiter(60, MINUTE),
    reactionPerEvent: new RateLimiter(1_200, MINUTE),
    reactionPerIp: new RateLimiter(240, MINUTE),
    // Captions written or changed after the upload (one sent with a photo counts
    // with the upload). A guest fixing a typo saves a few times, not thirty.
    caption: new RateLimiter(20, MINUTE),
    captionPerEvent: new RateLimiter(400, MINUTE),
    captionPerIp: new RateLimiter(80, MINUTE),
    // "Photo of the night" ballots: one counts per guest session, the rest is a
    // script trying again. The event and address ceilings stop one that joins
    // again and again (a fresh session each time) from stuffing the ballot box.
    vote: new RateLimiter(5, MINUTE),
    votePerEvent: new RateLimiter(600, MINUTE),
    votePerIp: new RateLimiter(60, MINUTE),
    // Without TRUST_PROXY every client is "direct": no address to key on, so a
    // lower ceiling per event stands in for the per-address one. Still far above
    // a crowd voting at once: who may vote is what keeps ballots honest there.
    votePerEventDirect: new RateLimiter(300, MINUTE),
    /**
     * New guest sessions (see ensureGuestId), whichever route makes them: a
     * real guest gets one, a script throwing its cookie away asks again and
     * again. Generous per event, for a crowd arriving together; per address
     * only behind TRUST_PROXY, like the others.
     */
    newGuestPerEvent: new RateLimiter(1_000, MINUTE),
    newGuestPerIp: new RateLimiter(60, MINUTE),
    // Name changes, per guest: the name lives in the cookie, but each one is a request to answer.
    guestName: new RateLimiter(20, MINUTE),
    /**
     * "Find my photos": each search compares a face with every face of the
     * album. A guest needs one or two tries; the ceilings stop anyone from
     * walking through faces to learn who is in the album (a fresh guest id per
     * try runs into the event's and the address's).
     */
    faceSearch: new RateLimiter(5, 10 * MINUTE),
    faceSearchPerIp: new RateLimiter(20, 10 * MINUTE),
    faceSearchPerEvent: new RateLimiter(60, 10 * MINUTE),
    // A test email per click is plenty; this stops a stuck button from spamming.
    mailTest: new RateLimiter(5, MINUTE),
  };
}

export const limiters = (globalForLimiters.guestrollLimiters ??= create());

const globalForLocks = globalThis as unknown as {
  guestrollUploadLocks?: Set<string>;
};

/**
 * One upload at a time per guest. The quota check and the insert are separated
 * by image processing; without this, parallel requests all pass the check
 * before any of them is counted.
 */
export const uploadLocks = (globalForLocks.guestrollUploadLocks ??=
  new Set<string>());


const globalForMemory = globalThis as unknown as { guestrollUploadMemory?: MemoryBudget };

// Room for about ten full-size uploads (three copies each) being received at once.
export const uploadMemory = (globalForMemory.guestrollUploadMemory ??= new MemoryBudget(768 * 1024 * 1024));
