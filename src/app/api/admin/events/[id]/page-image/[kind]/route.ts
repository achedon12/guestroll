import { NextResponse } from "next/server";
import { toAdminEvent } from "@/lib/events";
import { deletePageImage, storePageImage } from "@/lib/guestPage/images";
import { IMAGE_KINDS, type ImageKind } from "@/lib/guestPage/style";
import { apiError, rateLimited, requireEventAdmin } from "@/lib/http";
import { ImageQueueFullError, InvalidImageError } from "@/lib/images/process";
import { BodyTooLargeError, readBodyCapped } from "@/lib/security/request";

type Context = RouteContext<"/api/admin/events/[id]/page-image/[kind]">;

/** A phone photo or a designed invitation: large enough for either, re-encoded much smaller. */
const MAX_PAGE_IMAGE_BYTES = 15 * 1024 * 1024;

const isKind = (kind: string): kind is ImageKind => (IMAGE_KINDS as readonly string[]).includes(kind);

/** The background (or header) picture, or the invitation card, of the custom guest page. */
export async function POST(request: Request, { params }: Context) {
  const { id, kind } = await params;
  const { event, denied } = await requireEventAdmin(request, id);
  if (denied) return denied;
  if (!isKind(kind)) return apiError("not_found");

  let file: File | null;
  try {
    const body = await readBodyCapped(request, MAX_PAGE_IMAGE_BYTES + 64 * 1024);
    const form = await new Response(body, { headers: { "Content-Type": request.headers.get("content-type") ?? "" } }).formData();
    const value = form.get("image");
    file = value instanceof File ? value : null;
  } catch (error) {
    return apiError(error instanceof BodyTooLargeError ? "too_large" : "bad_request");
  }
  if (!file || file.size === 0) return apiError("bad_request", { image: "required" });

  try {
    const updated = await storePageImage(event, kind, Buffer.from(await file.arrayBuffer()));
    if (!updated) return apiError("not_found");
    return NextResponse.json({ event: toAdminEvent(updated) });
  } catch (error) {
    if (error instanceof InvalidImageError) return apiError("invalid_image");
    if (error instanceof ImageQueueFullError) return rateLimited(2_000);
    throw error;
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const { id, kind } = await params;
  const { event, denied } = await requireEventAdmin(request, id);
  if (denied) return denied;
  if (!isKind(kind)) return apiError("not_found");
  const updated = await deletePageImage(event, kind);
  return updated ? NextResponse.json({ event: toAdminEvent(updated) }) : apiError("not_found");
}
