import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { BULK_CHUNK } from "@/lib/constants";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { deleteMessages, listMessages, setMessageStatus, toMessageDto } from "@/lib/messages";
import { spotLabels } from "@/lib/spots";
import { eventMomentRanges, momentCondition } from "@/lib/eventMoments";
import { messages as messagesTable } from "@/lib/db/schema";

type Context = RouteContext<"/api/admin/events/[id]/messages">;
const STATUSES = new Set(["visible", "pending", "hidden"] as const);

export async function GET(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const search = new URL(request.url).searchParams;
  const status = search.get("status") as "visible" | "pending" | "hidden" | null;
  const before = Number(search.get("before")) || undefined;
  const beforeId = search.get("beforeId") || undefined;
  const moment = momentCondition(eventMomentRanges(event), search.get("moment") || undefined, sql`${messagesTable.createdAt}`);
  const rows = listMessages(event, "book", { status: status && STATUSES.has(status) ? status : undefined, before, beforeId, limit: 50, moment });
  const last = rows.length === 50 ? rows[rows.length - 1] : undefined;
  const places = spotLabels(event.id, rows.map((m) => m.spotId));
  return NextResponse.json({ messages: rows.map((m) => ({ ...toMessageDto(m, {}), place: (m.spotId && places.get(m.spotId)) || null })), nextCursor: last?.createdAt ?? null, nextCursorId: last?.id ?? null });
}

/** `{ action: "approve" | "hide" | "delete", ids }`, as for photos. */
export async function POST(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body as { action?: unknown; ids?: unknown } | undefined;
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id): id is string => typeof id === "string").slice(0, BULK_CHUNK) : [];
  if (!ids.length) return apiError("bad_request", { ids: "required" });
  switch (body?.action) {
    case "approve":
      return NextResponse.json({ changed: setMessageStatus(ids, event.id, "visible") });
    case "hide":
      return NextResponse.json({ changed: setMessageStatus(ids, event.id, "hidden") });
    case "delete":
      return NextResponse.json({ changed: await deleteMessages(ids, event.id) });
    default:
      return apiError("bad_request", { action: "approve | hide | delete" });
  }
}
