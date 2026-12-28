import { track } from "@/lib/activity";
import { archiveResponse, placeFolders } from "@/lib/archive";
import { signalDownload } from "@/lib/downloadSignal";
import { apiError, requireEventAdmin } from "@/lib/http";
import { getT } from "@/lib/i18n/server";
import { listForArchive } from "@/lib/photos";
import { listSpots } from "@/lib/spots";
import { eventMomentRanges, momentFolders } from "@/lib/eventMoments";

/**
 * `?all=1` also includes pending and hidden photos; `?favorites=1` is the hosts' "best of".
 * `?places=1`: one folder per place (table), and one for the photos sent from none.
 * `?moments=1`: one folder per moment of the programme (places inside them with both).
 * `?files=originals`: the photos without the frame the server drew on them (see
 * `archiveResponse`); framed, as everything shows them, by default.
 * `?dl=`: see `signalDownload`.
 */
export async function GET(request: Request, { params }: RouteContext<"/api/admin/events/[id]/archive">) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return signalDownload(request, denied);

  const search = new URL(request.url).searchParams;
  const scope = search.get("favorites") === "1" ? "favorites" : search.get("all") === "1" ? "all" : "visible";
  const photos = listForArchive(event.id, scope);
  // From the page, an empty ZIP is a refusal it can explain, like the album; a script still gets the empty file.
  if (photos.length === 0 && search.has("dl")) return signalDownload(request, apiError("not_found"));
  const t = await getT();
  const folders = search.get("places") === "1" ? placeFolders(listSpots(event.id), t("admin.spots.noSpot")) : undefined;
  const ranges = eventMomentRanges(event);
  const moments = search.get("moments") === "1" && ranges.length > 0 ? momentFolders(ranges, t("admin.moments.none")) : undefined;
  const originals = search.get("files") === "originals";
  const suffix = [scope === "favorites" ? "favorites" : "", originals ? "originals" : ""].filter(Boolean).join("-") || undefined;
  track("zip", event.id);
  // The hosts' ZIP keeps the approved captions whatever the event's setting: they're the hosts' to keep.
  return signalDownload(request, archiveResponse(event, photos, suffix, { captions: true, folders, moments, originals }));
}
