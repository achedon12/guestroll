import "server-only";
import { config } from "@/lib/config";
import type { EventRow, PhotoRow } from "@/lib/db/schema";
import { kickFaceIndexing } from "@/lib/faces";
import { apiError, rateLimited } from "@/lib/http";
import { ImageQueueFullError, InvalidImageError, processPhoto } from "@/lib/images/process";
import { runNudityQueue } from "@/lib/moderation/queue";
import { insertPhoto } from "@/lib/photos";
import { newId } from "@/lib/security/ids";
import { BodyTooLargeError, readBodyCapped } from "@/lib/security/request";
import { deletePhotoFiles, writePhotoFiles } from "@/lib/storage/files";
import { parseGuestName } from "@/lib/validation";

/**
 * Photos the hosts bring in rather than guests: their own import, and a
 * photographer link's. One file per request (the browser sends them in turn),
 * full quality, outside guest quotas and closing times.
 */

/** The file and the optional `credit` of one import request, or the error to answer. */
export async function readImportForm(request: Request): Promise<{ ok: true; file: File; credit: string | null } | { ok: false; response: Response }> {
  let file: File | null = null;
  let credit: string | null = null;
  try {
    const body = await readBodyCapped(request, config.maxUploadBytes + 64 * 1024);
    const form = await new Response(body, { headers: { "Content-Type": request.headers.get("content-type") ?? "" } }).formData();
    const value = form.get("photo");
    file = value instanceof File ? value : null;
    credit = parseGuestName(form.get("credit"));
  } catch (error) {
    return { ok: false, response: apiError(error instanceof BodyTooLargeError ? "too_large" : "bad_request") };
  }
  if (!file || file.size === 0) return { ok: false, response: apiError("bad_request", { photo: "required" }) };
  return { ok: true, file, credit };
}

/**
 * Processes and stores one imported file. `pending`: it waits for the hosts'
 * review (a photographer link that holds photos); otherwise it's published at
 * once. Checked by the automatic moderation like any photo, never held by it.
 */
export async function storeImport(
  event: EventRow,
  file: File,
  owner: { guestId: string; guestName: string | null; pending?: boolean },
): Promise<{ ok: true; photo: PhotoRow } | { ok: false; response: Response }> {
  let processed;
  try {
    processed = await processPhoto(Buffer.from(await file.arrayBuffer()));
  } catch (error) {
    if (error instanceof InvalidImageError) return { ok: false, response: apiError("invalid_image") };
    if (error instanceof ImageQueueFullError) return { ok: false, response: rateLimited(2_000) };
    throw error;
  }

  const id = newId();
  await writePhotoFiles(event.id, id, processed.files);
  try {
    const photo = insertPhoto({
      id,
      eventId: event.id,
      guestId: owner.guestId,
      guestName: owner.guestName,
      width: processed.width,
      height: processed.height,
      bytes: processed.files.original.length,
      status: owner.pending ? "pending" : "visible",
      analysis: processed.analysis,
      moderate: event,
      trusted: true,
    });
    if (event.faceSearch) kickFaceIndexing();
    if (photo.nudityCheck === "queued") void runNudityQueue().catch((error) => console.error("[moderation]", error));
    return { ok: true, photo };
  } catch (error) {
    await deletePhotoFiles(event.id, id);
    throw error;
  }
}
