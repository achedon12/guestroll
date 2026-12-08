import { placeCodesResponse } from "@/lib/archive";
import { signalDownload } from "@/lib/downloadSignal";
import { apiError, requireEventAdmin } from "@/lib/http";
import { eventQrPng, eventQrSvg } from "@/lib/qr/server";
import { listSpots } from "@/lib/spots";

const SIZES = new Set([512, 1024, 2048, 4096]);

/**
 * Every place's QR code in one ZIP, in the hosts' order: `?format=svg` for print
 * shops, PNG otherwise (`?size=` 512 to 4096 px wide, 2048 by default).
 * `?dl=`: see `signalDownload`.
 */
export async function GET(request: Request, { params }: RouteContext<"/api/admin/events/[id]/spots/qr">) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return signalDownload(request, denied);

  const search = new URL(request.url).searchParams;
  const places = listSpots(event.id);
  if (places.length === 0) return signalDownload(request, apiError("not_found"));
  const size = Number(search.get("size"));
  const width = SIZES.has(size) ? size : 2048;
  const response =
    search.get("format") === "svg"
      ? placeCodesResponse(event, places, (place) => eventQrSvg(event, place), "svg")
      : placeCodesResponse(event, places, (place) => eventQrPng(event, width, place), "png");
  return signalDownload(request, response);
}
