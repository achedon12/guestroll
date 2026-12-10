import { NextResponse } from "next/server";
import { ensureGuestId, getGuestSession } from "@/lib/auth/session";
import { getViewer } from "@/lib/auth/viewer";
import { getEventBySlug } from "@/lib/events";
import { apiError, rateLimited, readJson } from "@/lib/http";
import { canEnterEvent } from "@/lib/policy";
import { isSameOrigin } from "@/lib/security/request";
import { getSpot, rememberSpot } from "@/lib/spots";

/**
 * `{ at }`: the place whose QR code the guest just scanned, remembered in their
 * cookie for this event, so the photos and messages they send later from this
 * phone carry it even without the code's parameter. A code that isn't one of
 * this event's places changes nothing: `{ spot: null }`, never an error.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/e/[slug]/spot">) {
  if (!isSameOrigin(request)) return apiError("forbidden");
  const event = getEventBySlug((await params).slug);
  if (!event) return apiError("not_found");
  if (!canEnterEvent(event, await getViewer())) return apiError("forbidden");

  const json = await readJson(request);
  if (!json.ok) return json.response;
  const spot = getSpot(event.id, (json.body as { at?: unknown } | undefined)?.at);
  if (!spot) return NextResponse.json({ spot: null });
  const session = await getGuestSession();
  const minted = ensureGuestId(session, request, event.id);
  if (typeof minted !== "string") return rateLimited(minted.retryAfterMs);
  rememberSpot(session, event.id, spot.id);
  try {
    await session.save();
  } catch (error) {
    // A cookie too big to save: the place goes unremembered (uploads still send
    // the code they were opened with), never a broken page for the guest.
    console.warn("[spot] could not remember the place:", error instanceof Error ? error.message : error);
  }
  return NextResponse.json({ spot: { id: spot.id, label: spot.label } });
}
