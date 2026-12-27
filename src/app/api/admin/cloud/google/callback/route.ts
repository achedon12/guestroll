import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getGoogleDriveSession } from "@/lib/auth/session";
import { connectGoogleDrive } from "@/lib/cloud/destination";
import { Drive, exchangeCode, googleDriveAvailable } from "@/lib/cloud/googleDrive";
import { requireAdmin } from "@/lib/http";
import { baseUrl } from "@/lib/urls";

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Back from Google's consent page. A GET by nature (a redirect), so it is
 * protected by the `state` only this browser holds, for the owner who started
 * it: a forged link can't connect someone else's Drive.
 */
export async function GET(request: Request) {
  const origin = await baseUrl();
  const back = (result: string) => NextResponse.redirect(`${origin}/admin/settings/data?google=${result}#cloud`);
  const { admin, denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return back("expired");
  if (!googleDriveAvailable()) return back("unavailable");

  const search = new URL(request.url).searchParams;
  const session = await getGoogleDriveSession();
  const expected = { state: session.state, verifier: session.verifier, accountId: session.accountId };
  // Used once, whatever happens next.
  session.destroy();
  const state = search.get("state");
  if (!state || !expected.state || !expected.verifier || !same(state, expected.state) || expected.accountId !== admin.id) return back("expired");
  // The owner said no on Google's page.
  if (search.get("error")) return back("denied");
  const code = search.get("code");
  if (!code) return back("expired");

  try {
    const { refreshToken } = await exchangeCode(code, `${origin}/api/admin/cloud/google/callback`, expected.verifier);
    const email = await new Drive(refreshToken).account().catch(() => null);
    connectGoogleDrive(refreshToken, email);
    return back("connected");
  } catch (error) {
    console.error("[google-drive]", (error as Error).message);
    return back("failed");
  }
}
