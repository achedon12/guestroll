import { NextResponse } from "next/server";
import { getGuestSession } from "@/lib/auth/session";
import { getViewer } from "@/lib/auth/viewer";
import { boothDevice } from "@/lib/booth";
import { getEventBySlug } from "@/lib/events";
import { canVote, castBallot, gamesOf } from "@/lib/games";
import { apiError, rateLimited, readJson } from "@/lib/http";
import { canEnterEvent } from "@/lib/policy";
import { limiters } from "@/lib/security/limiters";
import { clientIp, isSameOrigin } from "@/lib/security/request";

/**
 * `{ photoId }`: this guest session's ballot in the open "photo of the night"
 * vote. One per session: a second one answers `already_voted` and changes
 * nothing. The answer says nothing about the results.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/e/[slug]/games/vote">) {
  if (!isSameOrigin(request)) return apiError("forbidden");
  const event = getEventBySlug((await params).slug);
  if (!event) return apiError("not_found");
  // As a guest only: an admin's session or a gallery link never votes.
  const viewer = { ...(await getViewer()), admin: undefined };
  if (!viewer.guestId || !canEnterEvent(event, viewer)) return apiError("forbidden");
  if (!gamesOf(event).vote) return apiError("games_off");
  // The photo booth serves the whole room: one ballot from it would speak for nobody.
  const session = await getGuestSession();
  if (boothDevice(event, session)) return apiError("forbidden");

  const ip = clientIp(request);
  for (const check of [
    limiters.vote.consume(viewer.guestId),
    limiters.votePerEvent.consume(event.id),
    // No address to key on without TRUST_PROXY: a stricter ceiling per event instead.
    ip === "direct" ? limiters.votePerEventDirect.consume(event.id) : limiters.votePerIp.consume(ip),
  ]) {
    if (check && !check.allowed) return rateLimited(check.retryAfterMs);
  }

  const photoId = ((await readJson(request)) as { photoId?: unknown } | undefined)?.photoId;
  if (typeof photoId !== "string" || photoId.length > 64) return apiError("bad_request", { photoId: "invalid" });

  // A session made after the vote opened waits a while and sends a photo first,
  // so throwing the cookie away for a fresh one is no way to vote again.
  if (!canVote(event.id, viewer.guestId, session)) return apiError("vote_not_eligible");

  const result = castBallot(event.id, viewer.guestId, photoId);
  if (result !== "ok") return apiError(result);
  return NextResponse.json({ voted: true }, { headers: { "Cache-Control": "private, no-store" } });
}
