import { NextResponse } from "next/server";
import { getEventById } from "@/lib/events";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { processOutbox } from "@/lib/mail/outbox";
import { mailEnabled } from "@/lib/mail/settings";
import { publishSouvenir } from "@/lib/souvenir";
import { parsePublishInput } from "@/lib/souvenir/input";
import { souvenirState } from "@/lib/souvenir/page";
import { baseUrl } from "@/lib/urls";

/**
 * Publishes the souvenir album: its link, and the thank-you email to the
 * guests who left their address (`sendEmails`). Called again, it emails only
 * the guests who haven't had it yet; the link stays the same while it's active.
 * `{ password?, includePassword?, allowDownload?, expiresInDays?, sendEmails? }`,
 * the link's settings defaulting to the event's gallery-link ones.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/admin/events/[id]/souvenir/publish">) {
  const { admin, event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const parsed = parsePublishInput(json.body, {
    includePassword: event.galleryMailIncludesPassword,
    allowDownload: event.galleryLinkDownload,
    expiresInDays: event.galleryLinkDays,
  });
  if (!parsed.ok) return apiError("bad_request", parsed.errors);
  const result = publishSouvenir(event, parsed.value, await baseUrl());
  if (result === "empty") return apiError("bad_request", { souvenir: "empty" });
  // The first batch leaves now; the scheduler sends the rest, a batch per run (see processOutbox).
  if (result.queued > 0 && mailEnabled()) void processOutbox().catch((error) => console.error("[mail]", error));
  return NextResponse.json({
    publishedNow: result.publishedNow,
    queued: result.queued,
    souvenir: souvenirState(getEventById(event.id)!, { admin: admin.scope }),
  });
}
