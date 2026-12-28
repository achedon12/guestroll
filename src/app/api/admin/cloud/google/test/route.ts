import { NextResponse } from "next/server";
import { getGoogleDriveSettings, parseGoogleDriveBody } from "@/lib/cloud/destination";
import { Drive } from "@/lib/cloud/googleDrive";
import { apiError, rateLimited, readJson, requireAdmin } from "@/lib/http";
import { limiters } from "@/lib/security/limiters";

/** `{ folder }`: checks the connected Drive answers, and creates the albums' folder when missing. */
export async function POST(request: Request) {
  const { admin, denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  const limit = limiters.mailTest.consume(`google-drive:${admin.id}`);
  if (!limit.allowed) return rateLimited(limit.retryAfterMs);
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const parsed = parseGoogleDriveBody(json.body);
  if ("errors" in parsed) return apiError("bad_request", parsed.errors);
  const google = getGoogleDriveSettings();
  if (!google) return apiError("bad_request", { google: "not_connected" });
  try {
    const email = await new Drive(google.refreshToken).test(parsed.value.folder.split("/").filter(Boolean));
    return NextResponse.json({ ok: true, email });
  } catch (error) {
    return NextResponse.json({ ok: false, message: (error as Error).message.slice(0, 200) });
  }
}
