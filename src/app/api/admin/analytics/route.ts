import { NextResponse } from "next/server";
import { analyticsForForm, analyticsSource, saveAnalytics } from "@/lib/analytics/server";
import { parseAnalytics } from "@/lib/analytics/settings";
import { apiError, readJson, requireAdmin } from "@/lib/http";

export async function GET(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  return NextResponse.json(analyticsForForm());
}

/**
 * Saves the instance's analytics (`provider: "none"` turns them off). Refused
 * while the environment sets them: the form is read-only then.
 */
export async function PUT(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) return apiError("bad_request");
  if (analyticsSource() === "env") return apiError("forbidden", { analytics: "env" });
  const { provider, url, siteId, scope } = body as Record<string, unknown>;
  // A missing scope means the default (home page); an empty list is refused.
  const parsed = parseAnalytics({ provider, url, siteId, scope });
  if (!parsed.ok) return apiError("bad_request", parsed.errors);
  saveAnalytics(parsed.settings);
  return NextResponse.json(analyticsForForm());
}
