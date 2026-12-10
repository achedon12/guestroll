import { NextResponse } from "next/server";
import { gamesOf, gamesState, saveGames } from "@/lib/games";
import { applyGamesChange } from "@/lib/games/rules";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";

type Context = RouteContext<"/api/admin/events/[id]/games">;

/** The games as the hosts and the wall see them: settings, leaderboard, bingos, the vote and its results. */
export async function GET(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  return NextResponse.json(gamesState(event), { headers: { "Cache-Control": "private, no-store" } });
}

/** `{ leaderboard?, leaderboardGuests?, bingo?, bingoSize?, vote? }`: turns games on or off. */
export async function PATCH(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const next = applyGamesChange(gamesOf(event), json.body);
  if (!next) return apiError("bad_request", { games: "invalid" });
  saveGames(event.id, next);
  return NextResponse.json(gamesState({ ...event, games: JSON.stringify(next) }));
}
