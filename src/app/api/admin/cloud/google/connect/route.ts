import { NextResponse } from "next/server";
import { getGoogleDriveSession } from "@/lib/auth/session";
import { googleDriveAvailable, startAuthorization } from "@/lib/cloud/googleDrive";
import { apiError, requireAdmin } from "@/lib/http";
import { baseUrl } from "@/lib/urls";

/**
 * Starts connecting a Google Drive: returns Google's consent page to send the
 * browser to. The state and the PKCE verifier wait in an encrypted cookie, with
 * the owner who asked: only they can finish it, from this browser.
 */
export async function POST(request: Request) {
  const { admin, denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  if (!googleDriveAvailable()) return apiError("bad_request", { google: "not_available" });
  const { url, state, verifier } = startAuthorization(`${await baseUrl()}/api/admin/cloud/google/callback`);
  const session = await getGoogleDriveSession();
  Object.assign(session, { state, verifier, at: Date.now(), accountId: admin.id });
  await session.save();
  return NextResponse.json({ url });
}
