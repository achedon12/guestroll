import { NextResponse } from "next/server";
import { getGuestSession } from "@/lib/auth/session";
import { getViewer } from "@/lib/auth/viewer";
import { boothDevice } from "@/lib/booth";
import { config } from "@/lib/config";
import { getEventBySlug } from "@/lib/events";
import { faceInstance, searchFaces } from "@/lib/faces";
import { readSearchForm } from "@/lib/faces/consent";
import { FaceEngineBusyError, FaceImageError, selfiePrint } from "@/lib/faces/engine";
import { apiError, rateLimited, uploadCutOff } from "@/lib/http";
import { toPhotoDto } from "@/lib/photos";
import { canEnterEvent, canSearchFaces, reactionsOpen } from "@/lib/policy";
import { withReactions } from "@/lib/reactions";
import { limiters, uploadMemory } from "@/lib/security/limiters";
import { BodyTooLargeError, clientIp, isSameOrigin, readBodyCapped } from "@/lib/security/request";

type Context = RouteContext<"/api/e/[slug]/faces">;

/** The page shrinks the selfie to about 1 MB first; this leaves room for a phone that couldn't. */
const MAX_SELFIE_BYTES = 10 * 1024 * 1024;
const MULTIPART_OVERHEAD = 64 * 1024;

/**
 * "Find my photos": a selfie in (`selfie`, with `consent=yes`, the guest's
 * explicit agreement), the album's photos the guest appears in out, among
 * the ones they may see. The selfie is read in memory and never written
 * anywhere: its pixels and its print are gone when this answer leaves. Nothing
 * about the search is logged or counted, beyond the rate limits.
 */
export async function POST(request: Request, { params }: Context) {
  if (!isSameOrigin(request)) return apiError("forbidden");
  const event = getEventBySlug((await params).slug);
  if (!event) return apiError("not_found");
  // As a guest only: the hosts see the whole album anyway, a gallery link never joins the event.
  const session = await getGuestSession();
  const viewer = { ...(await getViewer()), admin: undefined, shares: undefined, booth: boothDevice(event, session) };
  if (!viewer.guestId || !canEnterEvent(event, viewer)) return apiError("forbidden");
  if (!canSearchFaces(event, viewer, faceInstance())) return apiError("face_search_off");

  // Every try counts, a failed one too: walking through faces must stay slow.
  const ip = clientIp(request);
  for (const check of [
    limiters.faceSearch.consume(viewer.guestId),
    limiters.faceSearchPerEvent.consume(event.id),
    ip === "direct" ? null : limiters.faceSearchPerIp.consume(ip),
  ]) {
    if (check && !check.allowed) return rateLimited(check.retryAfterMs);
  }

  const hold = uploadMemory.hold();
  let selfie: Buffer;
  try {
    let form: FormData;
    try {
      const body = await readBodyCapped(request, Math.min(MAX_SELFIE_BYTES, config.maxUploadBytes) + MULTIPART_OVERHEAD, hold);
      form = await new Response(body, { headers: { "Content-Type": request.headers.get("content-type") ?? "" } }).formData();
    } catch (error) {
      const cutOff = uploadCutOff(error);
      if (cutOff) return cutOff;
      return apiError(error instanceof BodyTooLargeError ? "too_large" : "bad_request");
    }
    // Checked by the server too: no consent, no analysis, whatever the page did.
    const parsed = readSearchForm(form);
    if (!parsed.ok) return apiError("bad_request", { [parsed.field]: "required" });
    selfie = Buffer.from(await parsed.selfie.arrayBuffer());
  } finally {
    hold.release();
  }

  let result;
  try {
    result = await selfiePrint(selfie);
  } catch (error) {
    if (error instanceof FaceImageError) return apiError("invalid_image");
    if (error instanceof FaceEngineBusyError) return rateLimited(5_000);
    throw error;
  } finally {
    selfie.fill(0);
  }
  if (!result.ok) return apiError(result.reason);

  const dtos = searchFaces(event, result.print, viewer).map((p) => toPhotoDto(p, viewer, undefined, event));
  result.print.fill(0);
  return NextResponse.json(
    { photos: reactionsOpen(event) ? withReactions(dtos, viewer.guestId) : dtos },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
