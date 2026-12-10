import { getViewer } from "@/lib/auth/viewer";
import { getEventBySlug } from "@/lib/events";
import { pageImageResponse } from "@/lib/guestPage/serve";
import { apiError } from "@/lib/http";

/** The custom guest page's pictures, through the event's link (see `canViewPageImage`). */
export async function GET(_request: Request, { params }: RouteContext<"/api/e/[slug]/page-image/[file]">) {
  const { slug, file } = await params;
  const event = getEventBySlug(slug);
  if (!event) return apiError("not_found");
  return pageImageResponse(event, file, await getViewer(), "event");
}
