import { NextResponse } from "next/server";
import { parseCaption } from "@/lib/caption";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { setHostCaption, type HostCaptionChange } from "@/lib/photos";

type Context = RouteContext<"/api/admin/events/[id]/photos/[photoId]">;

/**
 * The hosts' hand on one photo's caption, without touching the photo:
 * `{ caption: "text" }` writes theirs (visible at once), `{ caption: null }`
 * removes it (and the guest can't write another on it), `{ captionStatus:
 * "hidden" | "visible" }` hides or shows the guest's text.
 */
export async function PATCH(request: Request, { params }: Context) {
  const { id, photoId } = await params;
  const { event, denied } = await requireEventAdmin(request, id);
  if (denied) return denied;

  const body = await readJson(request);
  if (typeof body !== "object" || body === null) return apiError("bad_request");
  const input = body as { caption?: unknown; captionStatus?: unknown };
  let change: HostCaptionChange;
  if (Object.hasOwn(input, "caption")) {
    const caption = parseCaption(input.caption);
    if (!caption.ok) return apiError("bad_request", { caption: caption.error });
    // A blank text is a removal, as for guests.
    change = caption.caption === null ? { remove: true } : { caption: caption.caption };
  } else if (input.captionStatus === "hidden" || input.captionStatus === "visible") {
    change = { status: input.captionStatus };
  } else return apiError("bad_request", { caption: "caption | captionStatus" });

  const photo = setHostCaption(event.id, photoId, change);
  if (!photo) return apiError("not_found");
  return NextResponse.json({ caption: photo.caption, captionStatus: photo.captionStatus });
}
