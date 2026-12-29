import { NextResponse } from "next/server";
import { apiError, requireEventAdmin } from "@/lib/http";
import { revokeUploadLink } from "@/lib/uploadLinks";

/** Revokes a photographer link: the next file it sends is refused, and so is every one after. */
export async function DELETE(request: Request, { params }: RouteContext<"/api/admin/events/[id]/upload-links/[linkId]">) {
  const { id, linkId } = await params;
  const { event, denied } = await requireEventAdmin(request, id);
  if (denied) return denied;
  return revokeUploadLink(linkId, event.id) ? NextResponse.json({ ok: true }) : apiError("not_found");
}
