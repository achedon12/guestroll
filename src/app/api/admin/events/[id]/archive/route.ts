import { track } from "@/lib/activity";
import { archiveResponse } from "@/lib/archive";
import { signalDownload } from "@/lib/downloadSignal";
import { apiError, requireEventAdmin } from "@/lib/http";
import { listForArchive } from "@/lib/photos";

/** `?all=1` also includes pending and hidden photos; `?favorites=1` is the hosts' "best of". `?dl=`: see `signalDownload`. */
export async function GET(request: Request, { params }: RouteContext<"/api/admin/events/[id]/archive">) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return signalDownload(request, denied);

  const search = new URL(request.url).searchParams;
  const scope = search.get("favorites") === "1" ? "favorites" : search.get("all") === "1" ? "all" : "visible";
  const photos = listForArchive(event.id, scope);
  // From the page, an empty ZIP is a refusal it can explain, like the album; a script still gets the empty file.
  if (photos.length === 0 && search.has("dl")) return signalDownload(request, apiError("not_found"));
  track("zip", event.id);
  // The hosts' ZIP keeps the approved captions whatever the event's setting: they're the hosts' to keep.
  return signalDownload(request, archiveResponse(event, photos, scope === "favorites" ? "favorites" : undefined, true));
}
