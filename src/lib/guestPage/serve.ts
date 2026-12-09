import "server-only";
import type { EventRow } from "@/lib/db/schema";
import { apiError } from "@/lib/http";
import { canViewPageImage, type Viewer } from "@/lib/policy";
import { PAGE_IMAGE_MIME, parsePageImageFile, readPageImage } from "./images";
import { readGuestPage } from "./style";

/** One file of a guest page picture, once `canViewPageImage` allowed it. Shared by the event's and the gallery link's routes. */
export async function pageImageResponse(event: EventRow, file: string, viewer: Pick<Viewer, "admin">, via: "event" | "share-open" | "share-locked"): Promise<Response> {
  const wanted = parsePageImageFile(file);
  const style = readGuestPage(event.guestPage);
  const image = wanted ? style[wanted.kind] : null;
  // Refused and missing answer alike: a closed page doesn't say whether it has a picture.
  if (!wanted || !image || !image.widths.includes(wanted.width) || !canViewPageImage({ id: event.id, enabled: style.enabled }, viewer, via)) return apiError("not_found");
  const data = await readPageImage(event.id, wanted.kind, wanted.width, wanted.format);
  if (!data) return apiError("not_found");
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": PAGE_IMAGE_MIME[wanted.format],
      // URLs carry ?v=<upload time>: a new picture is a new URL. Private: a shared
      // cache must not keep serving it once the hosts turn their page off.
      "Cache-Control": style.enabled ? "private, max-age=31536000, immutable" : "private, no-store",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
