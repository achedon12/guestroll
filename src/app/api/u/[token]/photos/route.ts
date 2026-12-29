import { NextResponse } from "next/server";
import { getEventById } from "@/lib/events";
import { apiError, rateLimited } from "@/lib/http";
import { readImportForm, storeImport } from "@/lib/photoImport";
import { limiters, uploadLocks, uploadMemory } from "@/lib/security/limiters";
import { storageFull } from "@/lib/storage";
import { getUploadLinkByToken, isUploadLinkActive, linkGuestId, recordUploadLinkUse } from "@/lib/uploadLinks";

/**
 * One photo from a photographer link. The link is checked on every file, so
 * revoking it or letting it expire stops an upload in progress (read again
 * once the file is in). Like the hosts' import: full quality, outside guest
 * quotas and closing times. Unlike it, the body counts against the shared
 * upload memory with the guests' read deadline, and the automatic moderation
 * may hold a photo, as a guest's. Held for review when the link says so or
 * the event pre-moderates. Nothing here reads the event's photos.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/u/[token]/photos">) {
  const link = getUploadLinkByToken((await params).token);
  const event = link && isUploadLinkActive(link) ? getEventById(link.eventId) : undefined;
  if (!link || !event) return apiError("not_found");

  const guestId = linkGuestId(link.id);
  // One file at a time per link, like a guest's phone: the page sends them in turn.
  if (uploadLocks.has(guestId)) return rateLimited(1_000);
  uploadLocks.add(guestId);
  try {
    const limit = limiters.upload.consume(guestId);
    if (!limit.allowed) return rateLimited(limit.retryAfterMs);
    if (await storageFull()) return apiError("storage_full");

    const hold = uploadMemory.hold();
    try {
      const form = await readImportForm(request, hold);
      if (!form.ok) return form.response;
      // Read again once the file is in: revoked or expired during a slow upload, it stops here.
      // The event too: its moderation may have changed, or it may be gone.
      const fresh = getUploadLinkByToken(link.token);
      const current = fresh && isUploadLinkActive(fresh) ? getEventById(fresh.eventId) : undefined;
      if (!fresh || !current) return apiError("not_found");
      const stored = await storeImport(current, form.file, {
        guestId,
        guestName: fresh.credit,
        // Pre-moderation holds every photo for the hosts, a photographer's too.
        pending: fresh.holdForReview || current.moderation === "pre",
        trusted: false,
      });
      if (!stored.ok) return stored.response;
      recordUploadLinkUse(link.id);
      // The photographer learns no more than that it arrived: no photo data, no address to the file.
      return NextResponse.json({ ok: true, pending: stored.photo.status === "pending" }, { status: 201 });
    } finally {
      hold.release();
    }
  } finally {
    uploadLocks.delete(guestId);
  }
}
