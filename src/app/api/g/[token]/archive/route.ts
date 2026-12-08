import { track } from "@/lib/activity";
import { archiveResponse } from "@/lib/archive";
import { apiError } from "@/lib/http";
import { incrementDownloads, listForArchive } from "@/lib/photos";
import { canDownloadAlbum, captionsOpen } from "@/lib/policy";
import { resolveShare } from "@/lib/shareAccess";
import { souvenirPhotosForPage } from "@/lib/souvenir";

export async function GET(_request: Request, { params }: RouteContext<"/api/g/[token]/archive">) {
  const access = await resolveShare((await params).token);
  if (access.status === "missing") return apiError("not_found");
  if (access.status === "locked" || !canDownloadAlbum(access.event, access.viewer, access.grant)) return apiError("forbidden");

  // The souvenir link's ZIP holds the album, numbered in its order.
  const souvenir = access.share.souvenir;
  const rows = souvenir ? souvenirPhotosForPage(access.event.id) : listForArchive(access.event.id, access.share.favoritesOnly ? "favorites" : "visible");
  if (souvenir && rows.length === 0) return apiError("not_found");
  incrementDownloads(rows.map((p) => p.id));
  track("zip", access.event.id);
  // Captions as the link shows them: only while the event shows captions.
  return archiveResponse(access.event, rows, souvenir ? "souvenir" : undefined, { captions: captionsOpen(access.event) });
}
