import { NextResponse } from "next/server";
import { BULK_CHUNK, SELECT_MAX } from "@/lib/constants";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { changePhotoStatus, countPhotosByFilter, countPhotosBySpot, countPhotosByMoment, deletePhotos, listPhotoIds, listPhotos, setFavorite, setPhotoStatus, toPhotoDto, eventBlurThreshold } from "@/lib/photos";
import { withReactions } from "@/lib/reactions";
import { eventMomentRanges, momentCondition } from "@/lib/eventMoments";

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
  const ranges = eventMomentRanges(event);
  const moment = momentCondition(ranges, search.get("moment") ?? undefined);
  const loved = search.get("loved") === "1";
  const filters = {
    captions: search.get("captions") === "pending",
    blurryBelow: flag === "blurry" ? blurryBelow : undefined,
    duplicates: flag === "duplicates",
    loved,
    favorite: search.get("favorites") === "1",
    challengeId,
    spotId,
    moment,
    status: status && STATUSES.has(status) ? status : undefined,
  };

  if (search.get("ids") === "1") {
    const rows = listPhotoIds(event, filters, MAX_IDS);
    // Pending videos are approved once watched, never blind: the client leaves them out of an approval.
    return NextResponse.json({ ids: rows.map((r) => r.id), pendingVideos: rows.filter((r) => r.pendingVideo).map((r) => r.id) });
  }
  // The place filter's counts follow the status tab and the challenge, like the list.
  const places = () => countPhotosBySpot(event.id, filters);
  // Empty for an event without moments: the page shows no moment filter then.
  const moments = () => countPhotosByMoment(event.id, ranges, filters);
  if (search.get("counts") === "1") return NextResponse.json({ counts: countPhotosByFilter(event.id, blurryBelow, { challengeId, spotId, moment }), places: places(), moments: moments() });

  // "Most loved" pages by hearts first: the next page starts under the last photo's count.
  const beforeLoves = loved && search.has("beforeLoves") ? Number(search.get("beforeLoves")) : undefined;
  if (beforeLoves !== undefined && !(Number.isInteger(beforeLoves) && beforeLoves >= 0)) return apiError("bad_request", { beforeLoves: "Expected a whole number" });
  const rows = listPhotos(event, "album", { ...filters, before, beforeId, beforeLoves, limit: 100 });
  const photos = withReactions(rows.map((p) => toPhotoDto(p, { admin: admin.scope }, blurryBelow)));
  const last = rows.length === 100 ? photos[photos.length - 1] : undefined;
  return NextResponse.json({
    photos,
    // Send both back as `before` and `beforeId`: the time alone skips photos sharing that millisecond.
    nextCursor: last?.createdAt ?? null,
    nextCursorId: last?.id ?? null,
    ...(loved ? { nextCursorLoves: last ? (last.reactions ?? 0) : null } : {}),
    // With the first page only: how many photos each filter shows, saving a request.
    ...(before ? {} : { counts: countPhotosByFilter(event.id, blurryBelow, { challengeId, spotId, moment }), places: places(), moments: moments() }),
  });
}

/**
 * Bulk actions: `{ action: "approve" | "hide" | "delete" | "favorite" | "unfavorite", ids: string[] }`.
 * Approving also approves the photos' waiting captions.
 */
export async function POST(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;

  const body = (await readJson(request)) as { action?: unknown; ids?: unknown; captions?: unknown } | undefined;
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id): id is string => typeof id === "string").slice(0, BULK_CHUNK) : [];
  if (ids.length === 0) return apiError("bad_request", { ids: "required" });

  switch (body?.action) {
    case "approve":
      // `captionsApproved`: the photos whose caption went along (the words the hosts saw).
      return NextResponse.json(changePhotoStatus(ids, event.id, "visible", seenCaptions(body.captions, ids)));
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

/**
 * `captions` sent with an approval: `{ [photoId]: caption }`, the words the
 * hosts' screen showed for the photos being approved. Only those are approved
 * with their photo (see `setPhotoStatus`); anything else is ignored.
 */
function seenCaptions(value: unknown, ids: readonly string[]): Map<string, string> {
  const seen = new Map<string, string>();
  if (typeof value !== "object" || value === null || Array.isArray(value)) return seen;
  for (const id of ids) {
    const caption = Object.hasOwn(value, id) ? (value as Record<string, unknown>)[id] : undefined;
    if (typeof caption === "string" && caption.length <= 2240) seen.set(id, caption);
  }
  return seen;
}
