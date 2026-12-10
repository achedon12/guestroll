import { NextResponse } from "next/server";
import { parseCaption } from "@/lib/caption";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { getPhoto, setHostCaption, type HostCaptionChange } from "@/lib/photos";

type Context = RouteContext<"/api/admin/events/[id]/photos/[photoId]">;

/**
 * The hosts' hand on one photo's caption, without touching the photo:
 * `{ caption: "text" }` writes theirs (visible at once), `{ caption: null }`
 * removes it (and the guest can't write another on it), `{ captionStatus:
 * "hidden" | "pending" }` hides the guest's text or sends it back to wait,
 * `{ captionStatus: "visible", seen }`
 * approves or shows it if it is still the text the hosts read (`409
 * caption_changed` otherwise).
 */
export async function PATCH(request: Request, { params }: Context) {
  const { id, photoId } = await params;
  const { event, denied } = await requireEventAdmin(request, id);
  if (denied) return denied;

  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body;
  if (typeof body !== "object" || body === null) return apiError("bad_request");
  const input = body as { caption?: unknown; captionStatus?: unknown; seen?: unknown };
  let change: HostCaptionChange;
  if (Object.hasOwn(input, "caption")) {
    const caption = parseCaption(input.caption);
    if (!caption.ok) return apiError("bad_request", { caption: caption.error });
    // A blank text is a removal, as for guests.
    change = caption.caption === null ? { remove: true } : { caption: caption.caption };
  } else if (input.captionStatus === "hidden" || input.captionStatus === "pending") {
    // Hidden, or back to waiting (the undo of a hide): nothing is shown, no words to check.
    change = { status: input.captionStatus };
  } else if (input.captionStatus === "visible") {
    // The words the hosts read: a guest may change them between their look and this click.
    if (typeof input.seen !== "string") return apiError("bad_request", { seen: "required" });
    change = { status: "visible", seen: input.seen };
  } else return apiError("bad_request", { caption: "caption | captionStatus" });

  const photo = setHostCaption(event.id, photoId, change);
  if (!photo) {
    const now = "seen" in change ? getPhoto(photoId) : undefined;
    return now && now.eventId === event.id && now.caption !== null ? apiError("caption_changed") : apiError("not_found");
  }
  return NextResponse.json({ caption: photo.caption, captionStatus: photo.captionStatus });
}
