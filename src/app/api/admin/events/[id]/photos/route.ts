import { NextResponse } from "next/server";
import { BULK_CHUNK, SELECT_MAX } from "@/lib/constants";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { countPhotosByFilter, deletePhotos, listPhotoIds, listPhotos, setFavorite, setPhotoStatus, toPhotoDto, eventBlurThreshold } from "@/lib/photos";

type Context = RouteContext<"/api/admin/events/[id]/photos">;
const STATUSES = new Set(["visible", "pending", "hidden"] as const);
/** "Select all" across pages fetches ids only, up to this many (the client says so past it). */
const MAX_IDS = SELECT_MAX;

export async function GET(request: Request, { params }: Context) {
  const { admin, event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;

  const search = new URL(request.url).searchParams;
  const status = search.get("status") as "visible" | "pending" | "hidden" | null;
  const before = Number(search.get("before")) || undefined;
  const beforeId = search.get("beforeId") || undefined;
  const blurryBelow = eventBlurThreshold(event.id);
  const flag = search.get("flag");
  const challengeId = search.get("challenge") ?? undefined;
  const spotId = search.get("spot") ?? undefined;
  const filters = {
    blurryBelow: flag === "blurry" ? blurryBelow : undefined,
    duplicates: flag === "duplicates",
    favorite: search.get("favorites") === "1",
    challengeId,
    spotId,
    status: status && STATUSES.has(status) ? status : undefined,
  };

  if (search.get("ids") === "1") {
    const rows = listPhotoIds(event, filters, MAX_IDS);
    // Pending videos are approved once watched, never blind: the client leaves them out of an approval.
    return NextResponse.json({ ids: rows.map((r) => r.id), pendingVideos: rows.filter((r) => r.pendingVideo).map((r) => r.id) });
  }
  if (search.get("counts") === "1") return NextResponse.json({ counts: countPhotosByFilter(event.id, blurryBelow, { challengeId, spotId }) });

  const rows = listPhotos(event, "album", { ...filters, before, beforeId, limit: 100 });
  const last = rows.length === 100 ? rows[rows.length - 1] : undefined;
  return NextResponse.json({
    photos: rows.map((p) => toPhotoDto(p, { admin: admin.scope }, blurryBelow)),
    // Send both back as `before` and `beforeId`: the time alone skips photos sharing that millisecond.
    nextCursor: last?.createdAt ?? null,
    nextCursorId: last?.id ?? null,
    // With the first page only: how many photos each filter shows, saving a request.
    ...(before ? {} : { counts: countPhotosByFilter(event.id, blurryBelow, { challengeId, spotId }) }),
  });
}

/** Bulk actions: `{ action: "approve" | "hide" | "delete" | "favorite" | "unfavorite", ids: string[] }`. */
export async function POST(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;

  const body = (await readJson(request)) as { action?: unknown; ids?: unknown } | undefined;
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id): id is string => typeof id === "string").slice(0, BULK_CHUNK) : [];
  if (ids.length === 0) return apiError("bad_request", { ids: "required" });

  switch (body?.action) {
    case "approve":
      return NextResponse.json({ changed: setPhotoStatus(ids, event.id, "visible") });
    case "hide":
      return NextResponse.json({ changed: setPhotoStatus(ids, event.id, "hidden") });
    case "delete":
      return NextResponse.json({ changed: await deletePhotos(ids, event.id) });
    case "favorite":
    case "unfavorite":
      return NextResponse.json({ changed: setFavorite(ids, event.id, body.action === "favorite") });
    default:
      return apiError("bad_request", { action: "approve | hide | delete | favorite | unfavorite" });
  }
}
