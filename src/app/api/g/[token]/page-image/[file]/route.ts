import { pageImageResponse } from "@/lib/guestPage/serve";
import { apiError } from "@/lib/http";
import { resolveShare } from "@/lib/shareAccess";

/**
 * The custom guest page's pictures behind a gallery link: its own route, so the
 * gallery never hands out the event's link, and only once this link is unlocked.
 */
export async function GET(_request: Request, { params }: RouteContext<"/api/g/[token]/page-image/[file]">) {
  const { token, file } = await params;
  const access = await resolveShare(token);
  if (access.status === "missing") return apiError("not_found");
  return pageImageResponse(access.event, file, access.status === "open" ? access.viewer : { admin: undefined }, access.status === "open" ? "share-open" : "share-locked");
}
