import { NextResponse } from "next/server";
import { gamesState, resetGame, type GameName } from "@/lib/games";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";

const GAMES: readonly GameName[] = ["leaderboard", "bingo", "vote"];

/** `{ game }`: starts that game over (see `resetGame`). Photos are never touched. */
export async function POST(request: Request, { params }: RouteContext<"/api/admin/events/[id]/games/reset">) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const game = (json.body as { game?: unknown } | undefined)?.game;
  if (!(GAMES as readonly unknown[]).includes(game)) return apiError("bad_request", { game: "invalid" });
  const settings = resetGame(event, game as GameName);
  return NextResponse.json(gamesState({ ...event, games: JSON.stringify(settings) }));
}
