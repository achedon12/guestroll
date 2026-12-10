import { NextResponse } from "next/server";
import { BULK_CHUNK, SELECT_MAX } from "@/lib/constants";
import { apiError, BULK_BODY_LIMIT, readJson, requireEventAdmin } from "@/lib/http";
import { kickFaceIndexing } from "@/lib/faces";
import { changePhotoStatus, countPhotosByFilter, countPhotosBySpot, countPhotosByMoment, deletePhotos, listPhotoIds, listPhotos, setFavorite, setPhotoStatus, toPhotoDto, eventBlurThreshold } from "@/lib/photos";
import { withReactions } from "@/lib/reactions";
import { eventMomentRanges, momentCondition } from "@/lib/eventMoments";
import { countReview, keepBest, keepPhotos, reviewContext, reviewFilter, withReview } from "@/lib/moderation/review";
import { REVIEW_REASONS, type ReviewReason } from "@/lib/moderation/settings";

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
  // "To review": what the automatic checks flagged, for one reason or any.
  const review = reviewContext(event, blurryBelow);
  const reason = search.get("reason");
  if (reason && !(REVIEW_REASONS as readonly string[]).includes(reason)) return apiError("bad_request", { reason: REVIEW_REASONS.join(" | ") });
  const reviewing = search.get("review") === "1";
  const filters = {
    review: reviewing ? reviewFilter(review, (reason as ReviewReason | null) ?? undefined) : undefined,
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
  // The tabs' counts, "To review" with its reasons.
  const counts = () => {
    const flagged = countReview(event.id, review, { challengeId, spotId, moment });
    return { counts: { ...countPhotosByFilter(event.id, blurryBelow, { challengeId, spotId, moment }), toReview: flagged.review }, reasons: flagged.reasons };
  };
  if (search.get("counts") === "1") return NextResponse.json({ ...counts(), places: places(), moments: moments() });

  // "Most loved" pages by hearts first: the next page starts under the last photo's count.
  const beforeLoves = loved && search.has("beforeLoves") ? Number(search.get("beforeLoves")) : undefined;
  if (beforeLoves !== undefined && !(Number.isInteger(beforeLoves) && beforeLoves >= 0)) return apiError("bad_request", { beforeLoves: "Expected a whole number" });
  const rows = listPhotos(event, "album", { ...filters, before, beforeId, beforeLoves, limit: 100 });
  const photos = withReview(withReactions(rows.map((p) => toPhotoDto(p, { admin: admin.scope }, blurryBelow))), rows, review);
  const last = rows.length === 100 ? photos[photos.length - 1] : undefined;
  return NextResponse.json({
    photos,
    // Send both back as `before` and `beforeId`: the time alone skips photos sharing that millisecond.
    nextCursor: last?.createdAt ?? null,
    nextCursorId: last?.id ?? null,
    ...(loved ? { nextCursorLoves: last ? (last.reactions ?? 0) : null } : {}),
    // With the first page only: how many photos each filter shows, saving a request.
    ...(before ? {} : { ...counts(), places: places(), moments: moments() }),
  });
}

/**
 * Bulk actions: `{ action: "approve" | "hide" | "delete" | "favorite" | "unfavorite" | "keep" | "keepBest", ids: string[] }`.
 * Approving also approves the photos' waiting captions. `keep` and `keepBest`
 * answer "To review" (see lib/moderation/review.ts).
 */
export async function POST(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;

  // Up to BULK_CHUNK ids, each with the caption the hosts saw.
  const json = await readJson(request, BULK_BODY_LIMIT);
  if (!json.ok) return json.response;
  const body = json.body as { action?: unknown; ids?: unknown; captions?: unknown } | undefined;
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id): id is string => typeof id === "string").slice(0, BULK_CHUNK) : [];
  if (ids.length === 0) return apiError("bad_request", { ids: "required" });

  switch (body?.action) {
    case "approve": {
      // `captionsApproved`: the photos whose caption went along (the words the hosts saw).
      const result = changePhotoStatus(ids, event.id, "visible", seenCaptions(body.captions, ids));
      // Visible now: "find my photos" may cover them, when the event has it on.
      if (event.faceSearch) kickFaceIndexing();
      return NextResponse.json(result);
    }
    case "hide":
      return NextResponse.json({ changed: setPhotoStatus(ids, event.id, "hidden") });
    case "delete":
      return NextResponse.json({ changed: await deletePhotos(ids, event.id) });
    case "favorite":
    case "unfavorite":
      return NextResponse.json({ changed: setFavorite(ids, event.id, body.action === "favorite") });
    case "keep":
      return NextResponse.json({ changed: keepPhotos(ids, event.id) });
    case "keepBest": {
      const { kept, hidden } = keepBest(ids, event.id, reviewContext(event));
      return NextResponse.json({ changed: kept + hidden, kept, hidden });
    }
    default:
      return apiError("bad_request", { action: "approve | hide | delete | favorite | unfavorite | keep | keepBest" });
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
