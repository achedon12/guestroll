import { NextResponse } from "next/server";
import { getViewer } from "@/lib/auth/viewer";
import { getEventBySlug } from "@/lib/events";
import { apiError, rateLimited } from "@/lib/http";
import { getPhoto } from "@/lib/photos";
import { canEnterEvent, canReact, reactionsOpen } from "@/lib/policy";
import { setReaction } from "@/lib/reactions";
import { limiters } from "@/lib/security/limiters";
import { clientIp, isSameOrigin } from "@/lib/security/request";

type Context = RouteContext<"/api/e/[slug]/photos/[photoId]/reaction">;

/** The guest's heart on a photo of the shared album. Sending it twice keeps one. */
export async function PUT(request: Request, context: Context) {
  return react(request, context, true);
}

/** Takes the guest's heart back; nothing to take back is fine too. */
export async function DELETE(request: Request, context: Context) {
  return react(request, context, false);
}

async function react(request: Request, { params }: Context, on: boolean) {
  if (!isSameOrigin(request)) return apiError("forbidden");
  const { slug, photoId } = await params;
  const event = getEventBySlug(slug);
  if (!event) return apiError("not_found");
  // As a guest only: an admin's session doesn't count as a heart, and a gallery
  // link (`gr_share`) never joins the event, so its visitors stop here.
  const viewer = { ...(await getViewer()), admin: undefined };
  if (!viewer.guestId || !canEnterEvent(event, viewer)) return apiError("forbidden");
  if (!reactionsOpen(event)) return apiError("reactions_off");
  // Pending, hidden, another event's or no such photo: one answer, so ids can't be probed.
  const photo = getPhoto(photoId);
  if (!photo || !canReact(event, photo, viewer)) return apiError("not_found");

  const ip = clientIp(request);
  for (const check of [
    limiters.reaction.consume(viewer.guestId),
    limiters.reactionPerEvent.consume(event.id),
    ip === "direct" ? null : limiters.reactionPerIp.consume(ip),
  ]) {
    if (check && !check.allowed) return rateLimited(check.retryAfterMs);
  }

  const reactions = setReaction(photo, viewer.guestId, on);
  return NextResponse.json({ reacted: on, reactions }, { headers: { "Cache-Control": "private, no-store" } });
}
