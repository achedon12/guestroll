import { NextResponse } from "next/server";
import { momentsStateFor, saveMoments } from "@/lib/eventMoments";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { isTimeZone, parseMoments } from "@/lib/moments";

type Context = RouteContext<"/api/admin/events/[id]/moments">;

/** The programme, its zone, and the photos each moment holds now. */
export async function GET(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  return NextResponse.json(momentsStateFor(event));
}

/**
 * `{ moments: [{ id?, label, start, end? }], timeZone: string | null }`: the
 * whole programme, replacing the one before (`[]` removes it). Photos follow
 * at once: nothing is stored on them (see lib/eventMoments.ts).
 */
export async function PUT(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body as { moments?: unknown; timeZone?: unknown } | undefined;
  const parsed = parseMoments(body?.moments);
  if (!parsed.ok) return apiError("bad_request", { moments: parsed.error });
  const zone = body?.timeZone === null || body?.timeZone === undefined || body.timeZone === "" ? null : body.timeZone;
  if (zone !== null && !isTimeZone(zone)) return apiError("bad_request", { timeZone: "Unknown time zone" });
  return NextResponse.json(momentsStateFor(saveMoments(event, parsed.value, zone)));
}
