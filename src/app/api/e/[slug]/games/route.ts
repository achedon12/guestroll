import { NextResponse } from "next/server";
import { getViewer } from "@/lib/auth/viewer";
import { getEventBySlug } from "@/lib/events";
import { guestGames, guestGamesState } from "@/lib/games";
import { apiError } from "@/lib/http";
import { canEnterEvent } from "@/lib/policy";

/**
 * The guest's games: their bingo grid, the leaderboard when the hosts show it
 * to guests, the vote (its photos and whether this session voted, never the
 * results until the hosts close it). As a guest only, like the guest page.
 */
export async function GET(_request: Request, { params }: RouteContext<"/api/e/[slug]/games">) {
  const event = getEventBySlug((await params).slug);
  if (!event) return apiError("not_found");
  const viewer = { ...(await getViewer()), admin: undefined };
  if (!viewer.guestId || !canEnterEvent(event, viewer)) return apiError("forbidden");
  const on = guestGames(event);
  if (!on.bingo && !on.leaderboard && !on.vote) return apiError("games_off");
  return NextResponse.json(guestGamesState(event, viewer.guestId), { headers: { "Cache-Control": "private, no-store" } });
}
