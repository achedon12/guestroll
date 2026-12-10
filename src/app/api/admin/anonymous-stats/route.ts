import { NextResponse } from "next/server";
import { setStatsSharing, statsForForm, statsSource } from "@/lib/anonymousStats/server";
import { apiError, readJson, requireAdmin } from "@/lib/http";

export async function GET(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  return NextResponse.json(statsForForm());
}

/**
 * Turns the anonymous statistics on or off (`{ "enabled": true }`). Refused
 * while ANONYMOUS_STATS sets them: the form is read-only then.
 */
export async function PUT(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) return apiError("bad_request");
  const { enabled } = body as Record<string, unknown>;
  // Strictly a boolean: "false" or 0 must not be read as a yes, nor a no.
  if (typeof enabled !== "boolean") return apiError("bad_request", { enabled: "invalid" });
  if (statsSource() === "env" || !setStatsSharing(enabled)) return apiError("forbidden", { anonymousStats: "env" });
  return NextResponse.json(statsForForm());
}
