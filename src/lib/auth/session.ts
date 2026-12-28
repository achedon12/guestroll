import "server-only";
import { cookies } from "next/headers";
import { getIronSession, type SessionOptions } from "iron-session";
import { config } from "@/lib/config";
import { newId } from "@/lib/security/ids";
import { limiters } from "@/lib/security/limiters";
import { clientIp } from "@/lib/security/request";
import { sessionSecret } from "./secret";

export interface AdminSession {
  accountId?: string;
  /** Must match `accounts.session_version`: a password change signs out every older cookie. */
  version?: number;
  /** Password checked, two-step code still to come: not signed in yet. */
  pending?: { accountId: string; version: number; at: number; method?: AuthMethod };
  /** How and when this session signed in: an account without a password re-authenticates by signing in again through its provider. */
  authMethod?: AuthMethod;
  authAt?: number;
}

export type AuthMethod = "password" | "sso";

export interface GuestSession {
  guestId?: string;
  name?: string;
  /** Events whose access code this browser has entered. */
  unlocked?: string[];
  /** Event id → booth key this device was set up with; only valid while it is still the event's key. */
  booths?: Record<string, string>;
  /** Ids of the places (tables) whose QR code this phone scanned last, one per event, most recent last; see `rememberSpot`. */
  spots?: string[];
  /**
   * When this guest id was minted (epoch ms). Absent on cookies made before it
   * was recorded. A "photo of the night" vote asks for a session that already
   * existed when it opened (see `voteEligibility`).
   */
  since?: number;
}

export interface ShareSession {
  /** Ids of gallery links this browser unlocked with their password. */
  shares?: string[];
}

const ADMIN_TTL_SECONDS = 12 * 60 * 60;
const GUEST_TTL_SECONDS = 30 * 24 * 60 * 60;

function options(cookieName: string, ttl: number): SessionOptions {
  return {
    cookieName,
    password: sessionSecret(),
    ttl,
    cookieOptions: {
      httpOnly: true,
      secure: config.secureCookies,
      sameSite: "lax",
      path: "/",
    },
  };
}

export async function getAdminSession() {
  return getIronSession<AdminSession>(await cookies(), options("gr_admin", ADMIN_TTL_SECONDS));
}

export async function getGuestSession() {
  return getIronSession<GuestSession>(await cookies(), options("gr_guest", GUEST_TTL_SECONDS));
}

/** The few minutes between leaving for the identity provider and coming back. */
export interface OidcSession {
  state?: string;
  nonce?: string;
  verifier?: string;
  at?: number;
  /** Set when a signed-in account is linking its identity, rather than signing in. */
  linkAccountId?: string;
}

export async function getOidcSession() {
  return getIronSession<OidcSession>(await cookies(), options("gr_oidc", 10 * 60));
}

/** The few minutes between leaving for Google to connect a Drive and coming back. */
export interface GoogleDriveSession {
  state?: string;
  verifier?: string;
  at?: number;
  /** The owner who clicked "Connect": only they may finish it. */
  accountId?: string;
}

export async function getGoogleDriveSession() {
  return getIronSession<GoogleDriveSession>(await cookies(), options("gr_gdrive", 10 * 60));
}

export async function getShareSession() {
  return getIronSession<ShareSession>(await cookies(), options("gr_share", GUEST_TTL_SECONDS));
}

/**
 * Returns the guest id, minting one on first visit; callers must `save()` the
 * session. Every guest session is made here, whichever route asks, so this is
 * where new ones are limited: a guest gets one, a script dropping its cookie
 * asks again and again. `{ retryAfterMs }` past 60 new sessions a minute from
 * one address (behind TRUST_PROXY), or 1,000 for the event: far above what a
 * crowd arriving together needs, and only spent on a session actually made.
 * An existing session never counts.
 */
export function ensureGuestId(session: GuestSession, request: Request, eventId: string): string | { retryAfterMs: number } {
  if (session.guestId) return session.guestId;
  const ip = clientIp(request);
  if (ip !== "direct") {
    const mine = limiters.newGuestPerIp.consume(ip);
    if (!mine.allowed) return { retryAfterMs: mine.retryAfterMs };
  }
  const shared = limiters.newGuestPerEvent.consume(eventId);
  if (!shared.allowed) {
    if (ip !== "direct") limiters.newGuestPerIp.refund(ip);
    return { retryAfterMs: shared.retryAfterMs };
  }
  session.guestId = newId();
  session.since = Date.now();
  return session.guestId;
}
