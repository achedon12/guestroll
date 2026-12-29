import { NextResponse } from "next/server";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { createUploadLink, photographerLinks, toUploadLinkDto, TooManyUploadLinks } from "@/lib/uploadLinks";
import { parseUploadLinkInput } from "@/lib/validation";

type Context = RouteContext<"/api/admin/events/[id]/upload-links">;

/** The event's photographer links, newest first, with the photos each one brought. */
export async function GET(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  return NextResponse.json({ links: photographerLinks(event.id) });
}

/** Creates a photographer link: an address that only uploads, credited to one name. */
export async function POST(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const parsed = parseUploadLinkInput(json.body);
  if (!parsed.ok) return apiError("bad_request", parsed.errors);
  try {
    const link = createUploadLink({
      eventId: event.id,
      credit: parsed.value.credit,
      holdForReview: parsed.value.holdForReview,
      expiresAt: parsed.value.expiresInDays > 0 ? Date.now() + parsed.value.expiresInDays * 86_400_000 : null,
    });
    return NextResponse.json({ link: toUploadLinkDto(link) }, { status: 201 });
  } catch (error) {
    if (error instanceof TooManyUploadLinks) return apiError("bad_request", { credit: "too_many" });
    throw error;
  }
}
