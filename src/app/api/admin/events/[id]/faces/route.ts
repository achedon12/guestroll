import { NextResponse } from "next/server";
import { toAdminEvent } from "@/lib/events";
import { faceInstance, faceStatus, indexExistingPhotos, setFaceSearch } from "@/lib/faces";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";

type Context = RouteContext<"/api/admin/events/[id]/faces">;

/** "Find my photos" for this event: on or off, what is indexed, when the prints go. */
export async function GET(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  return NextResponse.json({ status: faceStatus(event) }, { headers: { "Cache-Control": "private, no-store" } });
}

/**
 * `{ enabled: true, acknowledged: true }` turns it on: `acknowledged` says the
 * hosts read what it takes of them (inform the guests, their consent), and
 * nothing turns it on without. `{ enabled: false }` turns it off and deletes
 * every print of the event at once.
 */
export async function PUT(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body as { enabled?: unknown; acknowledged?: unknown } | undefined;
  if (typeof body?.enabled !== "boolean") return apiError("bad_request", { enabled: "invalid" });
  if (body.enabled && !faceInstance().enabled) return apiError("face_search_off");
  if (body.enabled && body.acknowledged !== true) return apiError("bad_request", { acknowledged: "required" });
  const row = setFaceSearch(event.id, body.enabled);
  if (!row) return apiError("not_found");
  return NextResponse.json({ event: toAdminEvent(row), status: faceStatus(row) });
}

/** `{ action: "index-existing" }`: the photos sent before it was turned on are covered too. */
export async function POST(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body as { action?: unknown } | undefined;
  if (body?.action !== "index-existing") return apiError("bad_request", { action: "index-existing" });
  if (!faceStatus(event).indexing) return apiError("face_search_off");
  indexExistingPhotos(event.id);
  return NextResponse.json({ status: faceStatus(event) });
}
