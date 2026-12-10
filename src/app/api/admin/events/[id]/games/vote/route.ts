import { NextResponse } from "next/server";
import { closeVote, gamesOf, gamesState, pickCandidates, startVote, VoteError } from "@/lib/games";
import { VOTE_SOURCES, type VoteSource } from "@/lib/games/rules";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";

type Context = RouteContext<"/api/admin/events/[id]/games/vote">;

function voteError(error: unknown) {
  if (error instanceof VoteError) return apiError("bad_request", { vote: error.reason });
  throw error;
}

/**
 * Starts a "photo of the night" vote: `{ source: "favorites" | "loved", count? }`
 * takes the hosts' favorites or the most loved photos, `{ source: "manual",
 * photoIds }` the ones they picked, in that order.
 */
export async function POST(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  if (!gamesOf(event).vote) return apiError("games_off");
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body as { source?: unknown; count?: unknown; photoIds?: unknown } | undefined;
  const source = body?.source;
  if (!(VOTE_SOURCES as readonly unknown[]).includes(source)) return apiError("bad_request", { source: "invalid" });
  const count = typeof body?.count === "number" && Number.isFinite(body.count) ? body.count : undefined;
  try {
    startVote(event.id, source as VoteSource, pickCandidates(event.id, source as VoteSource, { count, photoIds: body?.photoIds }));
  } catch (error) {
    return voteError(error);
  }
  return NextResponse.json(gamesState(event), { status: 201 });
}

/** `{ status: "closed" }`: closes the open vote; the wall and the guests then see the winner. */
export async function PATCH(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body as { status?: unknown } | undefined;
  if (body?.status !== "closed") return apiError("bad_request", { status: "invalid" });
  try {
    closeVote(event.id);
  } catch (error) {
    return voteError(error);
  }
  return NextResponse.json(gamesState(event));
}
