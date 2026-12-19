import { NextResponse } from "next/server";
import { apiError, requireAdmin } from "@/lib/http";
import { getEventById } from "@/lib/events";
import { isEventAdmin } from "@/lib/policy";
import { csvCell } from "@/lib/archive";
import { getStats } from "@/lib/stats";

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
  const body = ["bucket,uploads,views,downloads", ...rows].join("\r\n");
  return new Response(`\ufeff${body}\r\n`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="guestroll-stats-${event.slug}.csv"`,
    },
  });
}
