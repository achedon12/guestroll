import { NextResponse } from "next/server";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { createSpots, listSpots, MAX_SPOTS, parseSpotLabel, reorderSpots, TooManySpots } from "@/lib/spots";

type Context = RouteContext<"/api/admin/events/[id]/spots">;

export async function GET(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  return NextResponse.json({ spots: listSpots(event.id) });
}

/**
 * `{ label }`: a new place with its own QR code, at the end of the list.
 * `{ labels: [...] }`: several at once ("Table 1" to "Table 12"), in that order.
 */
export async function POST(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body as { label?: unknown; labels?: unknown } | undefined;
  const raw = Array.isArray(body?.labels) ? body.labels : [body?.label];
  if (raw.length === 0 || raw.length > MAX_SPOTS) return apiError("bad_request", { labels: "invalid" });
  const labels = raw.map(parseSpotLabel);
  if (labels.some((label) => label === null)) return apiError("bad_request", { label: "invalid" });
  let created;
  try {
    created = createSpots(event.id, labels as string[]).map((s) => ({ id: s.id, label: s.label, photos: 0 }));
  } catch (error) {
    if (error instanceof TooManySpots) return apiError("bad_request", { label: "too_many" });
    throw error;
  }
  return NextResponse.json(Array.isArray(body?.labels) ? { spots: created } : { spot: created[0] }, { status: 201 });
}

/** `{ ids: [...] }`: the places in this order. Unknown ids are ignored, places left out go after the others. */
export async function PUT(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const ids = (json.body as { ids?: unknown } | undefined)?.ids;
  if (!Array.isArray(ids) || ids.length > MAX_SPOTS * 2 || !ids.every((id) => typeof id === "string")) return apiError("bad_request", { ids: "invalid" });
  reorderSpots(event.id, ids);
  return NextResponse.json({ spots: listSpots(event.id) });
}
