import { NextResponse } from "next/server";
import { apiError } from "@/lib/http";
import { listPhotos, toPhotoDto } from "@/lib/photos";
import { resolveShare } from "@/lib/shareAccess";
import { souvenirPhotoDtos } from "@/lib/souvenir/page";
import { eventMomentRanges, momentCondition } from "@/lib/eventMoments";

const PAGE = 60;

/** The album behind a gallery link: visible photos only, newest first. */
export async function GET(request: Request, { params }: RouteContext<"/api/g/[token]/photos">) {
  const access = await resolveShare((await params).token);
  if (access.status === "missing") return apiError("not_found");
  if (access.status === "locked") return apiError("forbidden");

  // The souvenir album is short (100 photos at most) and in the hosts' order: one page.
  if (access.share.souvenir) return NextResponse.json({ photos: souvenirPhotoDtos(access.event), nextCursor: null }, { headers: { "Cache-Control": "private, no-store" } });

  const search = new URL(request.url).searchParams;
  const before = Number(search.get("before")) || undefined;
  const challengeId = search.get("challenge") ?? undefined;
  const moment = momentCondition(eventMomentRanges(access.event), search.get("moment") ?? undefined);
  // The album filtered to visible: exactly what canViewPhoto lets a link see.
  const rows = listPhotos(access.event, "album", { status: "visible", favorite: access.share.favoritesOnly, challengeId, moment, before, limit: PAGE });
  const asLink = { admin: undefined, guestId: undefined };
  return NextResponse.json(
    // Captions like guest names: the visible ones, while the event shows captions.
    { photos: rows.map((p) => ({ ...toPhotoDto(p, asLink, undefined, access.event), downloads: undefined })), nextCursor: rows.length === PAGE ? rows[rows.length - 1].createdAt : null },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
