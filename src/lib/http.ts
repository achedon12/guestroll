import "server-only";
import { NextResponse } from "next/server";
import { getAdmin, type AdminIdentity } from "@/lib/auth/admin";
import { config } from "@/lib/config";
import type { EventRow } from "@/lib/db/schema";
import { getEventById } from "@/lib/events";
import { isEventAdmin } from "@/lib/policy";
import { BodyTooLargeError, isSameOrigin, readBodyCapped, ServerBusyError, UploadTooSlowError } from "@/lib/security/request";

export type ErrorCode =
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "too_large"
  | "rate_limited"
  | "upload_too_slow"
  | "uploads_closed"
  | "quota_reached"
  | "invalid_image"
  | "invalid_video"
  | "video_too_long"
  | "videos_off"
  | "name_required"
  | "invalid_code"
  | "storage_full"
  | "event_full"
  | "reactions_off"
  | "captions_off"
  | "caption_locked"
  | "caption_changed"
  | "deletion_off"
  | "games_off"
  | "vote_closed"
  | "already_voted"
  | "vote_not_eligible"
  | "face_search_off"
  | "no_face"
  | "several_faces";

const STATUS: Record<ErrorCode, number> = {
  bad_request: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  too_large: 413,
  rate_limited: 429,
  // Not 408: browsers silently send the whole body again after a 408 on a reused connection.
  upload_too_slow: 400,
  uploads_closed: 403,
  quota_reached: 403,
  invalid_image: 415,
  invalid_video: 415,
  video_too_long: 413,
  videos_off: 403,
  name_required: 403,
  invalid_code: 401,
  storage_full: 507,
  // The hosts' own limit for this event (see lib/eventStorage.ts): a rule, not a failure.
  event_full: 403,
  reactions_off: 403,
  captions_off: 403,
  caption_locked: 403,
  caption_changed: 409,
  deletion_off: 403,
  games_off: 403,
  vote_closed: 409,
  already_voted: 409,
  vote_not_eligible: 403,
  face_search_off: 403,
  no_face: 422,
  several_faces: 422,
};

/** Error bodies carry a stable `code` the UI translates; `details` is for field errors. */
export function apiError(code: ErrorCode, details?: Record<string, string>, headers?: HeadersInit) {
  return NextResponse.json({ error: code, ...(details ? { details } : {}) }, { status: STATUS[code], headers });
}

export function rateLimited(retryAfterMs: number) {
  return apiError("rate_limited", undefined, { "Retry-After": String(Math.ceil(retryAfterMs / 1000)) });
}

/**
 * The answer to an upload body the server stopped reading for its own sake, or
 * null for any other error. No room left is `rate_limited`: the phone waits its
 * turn without using up an attempt. A body too slow or stalled is
 * `upload_too_slow`: it counts as an attempt, or a weak signal would send the
 * same file forever and hold up everything queued behind it.
 */
export function uploadCutOff(error: unknown): NextResponse | null {
  if (error instanceof UploadTooSlowError) return apiError("upload_too_slow");
  if (error instanceof ServerBusyError) return rateLimited(2_000);
  return null;
}

type Guarded<T> = ({ denied: null } & T) | ({ denied: NextResponse } & { [K in keyof T]: null });

/**
 * Gate for every admin route. Mutations additionally require a same-origin
 * request: the admin cookie is `SameSite=Lax`, which still lets a top-level
 * cross-site form POST through in some browsers. `owner` restricts the route
 * to owners (instance settings, accounts, backups).
 */
/**
 * `notInDemo`: what a public demo must not let visitors do, sending anything
 * out (email, webhooks), touching the host (updates, backups and their
 * secrets) or locking the shared account (passwords, two-step, accounts).
 */
export async function requireAdmin(request: Request, options: { owner?: boolean; notInDemo?: boolean } = {}): Promise<Guarded<{ admin: AdminIdentity }>> {
  if (request.method !== "GET" && request.method !== "HEAD" && !isSameOrigin(request)) return { denied: apiError("forbidden"), admin: null };
  // Declared by each route, not matched on the URL: no path spelling can slip past it.
  if (config.demo.enabled && options.notInDemo) return { denied: apiError("forbidden", { demo: "disabled" }), admin: null };
  const admin = await getAdmin();
  if (!admin) return { denied: apiError("unauthorized"), admin: null };
  if (options.owner && admin.role !== "owner") return { denied: apiError("forbidden"), admin: null };
  return { denied: null, admin };
}

/**
 * Gate for routes about one event. An event outside the admin's scope answers
 * 404, like a missing one: organizers can't probe other events' ids.
 */
export async function requireEventAdmin(request: Request, eventId: string): Promise<Guarded<{ admin: AdminIdentity; event: EventRow }>> {
  const { admin, denied } = await requireAdmin(request);
  if (denied) return { denied, admin: null, event: null };
  const event = getEventById(eventId);
  if (!event || !isEventAdmin(event.id, { admin: admin.scope })) return { denied: apiError("not_found"), admin: null, event: null };
  return { denied: null, admin, event };
}

/**
 * Cap on a JSON body unless the route asks for more. Next.js puts no limit on
 * a route handler's body, and many of these routes answer before anyone signs
 * in: without it, one request could make the server buffer as much as it sends.
 * Every API payload but a few admin bulk ones fits in a fraction of it.
 */
export const JSON_BODY_LIMIT = 64 * 1024;

/** Creating or editing an event: its guest page texts in every language. */
export const EVENT_BODY_LIMIT = 256 * 1024;
/** Bulk photo actions: up to `BULK_CHUNK` ids, each with its caption. */
export const BULK_BODY_LIMIT = 1024 * 1024;

export type JsonBody = { ok: true; body: unknown } | { ok: false; response: NextResponse };

/**
 * The request's JSON, read through `readBodyCapped`: refused on a declared
 * `Content-Length` past `maxBytes` before reading anything, and cut off as soon
 * as the bytes received go past it (chunked or lying requests). Too large
 * answers 413 `too_large`; a body that isn't JSON gives `body: undefined`, as
 * before, for the route's own validation to refuse.
 */
export async function readJson(request: Request, maxBytes = JSON_BODY_LIMIT): Promise<JsonBody> {
  let bytes: Uint8Array;
  try {
    bytes = await readBodyCapped(request, maxBytes);
  } catch (error) {
    if (error instanceof BodyTooLargeError) return { ok: false, response: apiError("too_large") };
    // A stream broken mid-way: the same as a body that doesn't parse.
    return { ok: true, body: undefined };
  }
  try {
    return { ok: true, body: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { ok: true, body: undefined };
  }
}
