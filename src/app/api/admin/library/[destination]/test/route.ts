import { NextResponse } from "next/server";
import { testConnection } from "@/lib/cloud/webdav";
import { apiError, rateLimited, readJson, requireAdmin } from "@/lib/http";
import { testImmich } from "@/lib/library/immich";
import { needsSecret, parseImmichBody, parseWebdavBody, withSavedSecret } from "@/lib/library/settings";
import { isLibraryDestination } from "@/lib/library/types";
import { limiters } from "@/lib/security/limiters";

type Context = RouteContext<"/api/admin/library/[destination]/test">;

/**
 * Tries the form's values (with the saved secret when the form leaves it empty
 * for the same server). Answers `{ ok, version?, user? }` or `{ ok: false, message }`.
 */
export async function POST(request: Request, { params }: Context) {
  const { admin, denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  const { destination } = await params;
  if (!isLibraryDestination(destination)) return apiError("not_found");
  const limit = limiters.mailTest.consume(`library:${admin.id}`);
  if (!limit.allowed) return rateLimited(limit.retryAfterMs);
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body;
  try {
    if (destination === "immich") {
      const parsed = parseImmichBody(body);
      if ("errors" in parsed) return apiError("bad_request", parsed.errors);
      if (needsSecret("immich", parsed.value)) return apiError("bad_request", { apiKey: "required" });
      return NextResponse.json({ ok: true, ...(await testImmich(withSavedSecret("immich", parsed.value))) });
    }
    const parsed = parseWebdavBody(body);
    if ("errors" in parsed) return apiError("bad_request", parsed.errors);
    if (needsSecret("webdav", parsed.value)) return apiError("bad_request", { password: "required" });
    await testConnection({ ...withSavedSecret("webdav", parsed.value), network: "lan" });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ ok: false, message: (error as Error).message.slice(0, 200) });
  }
}
