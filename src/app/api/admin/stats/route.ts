import { NextResponse } from "next/server";
import { apiError, requireAdmin } from "@/lib/http";
import { getEventById } from "@/lib/events";
import { isEventAdmin } from "@/lib/policy";
import { csvCell } from "@/lib/archive";
import { eventMoments } from "@/lib/eventMoments";
import { NO_MOMENT } from "@/lib/moments";
import { listSpots } from "@/lib/spots";
import { getStats, type Coverage } from "@/lib/stats";

/**
 * One more section of the CSV, after a blank line: every moment or place in
 * the hosts' order (empty ones at 0), then the photos outside them if any.
 */
function coverageSection<Id extends string | null>(
  header: string,
  items: readonly { id: string; label: string }[],
  counts: readonly Coverage<Id>[],
  extra: { id: Id; label: string },
): string[] {
  if (items.length === 0) return [];
  const byId = new Map<string | null, Coverage<Id>>(counts.map((c) => [c.id, c]));
  const lines = items.map((i) => [csvCell(i.label), byId.get(i.id)?.photos ?? 0, byId.get(i.id)?.guests ?? 0].join(","));
  const outside = byId.get(extra.id);
  if (outside && outside.photos > 0) lines.push([csvCell(extra.label), outside.photos, outside.guests].join(","));
  return ["", `${header},photos,guests`, ...lines];
}

export async function GET(request: Request) {
  const { admin, denied } = await requireAdmin(request);
  if (denied) return denied;
  const { searchParams } = new URL(request.url);
  const eventId = searchParams.get("eventId");
  const csv = searchParams.get("format") === "csv";
  if (csv && !eventId) return apiError("bad_request");
  if (!eventId) return NextResponse.json(getStats(admin.scope));
  const event = getEventById(eventId);
  if (!event || !isEventAdmin(event.id, { admin: admin.scope })) return apiError("not_found");
  const stats = getStats(event.id);
  if (!csv) return NextResponse.json(stats);

  const rows = stats.series.map(({ bucket, uploads, views, downloads }) => [csvCell(bucket), uploads, views, downloads].join(","));
  const body = [
    "bucket,uploads,views,downloads",
    ...rows,
    ...coverageSection("moment", eventMoments(event), stats.moments, { id: NO_MOMENT, label: "(outside the programme)" }),
    ...coverageSection("place", listSpots(event.id), stats.spots, { id: null, label: "(no place)" }),
  ].join("\r\n");
  return new Response(`\ufeff${body}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="guestroll-stats-${event.slug}.csv"`,
    },
  });
}
