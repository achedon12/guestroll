import { NextResponse } from "next/server";
import { confirmEmailChange } from "@/lib/accounts";
import { config } from "@/lib/config";
import { apiError, rateLimited } from "@/lib/http";
import { limiters } from "@/lib/security/limiters";
import { clientIp, isSameOrigin } from "@/lib/security/request";

/**
 * Opens a confirmation link (public: the token is the credential, sent to the
 * new address). A POST from the page's button, not the GET of the link: mail
 * scanners that open links must not confirm anything on their own.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!isSameOrigin(request)) return apiError("forbidden");
  if (config.demo.enabled) return apiError("forbidden");
  const attempt = limiters.unlock.consume(`confirm-email:${clientIp(request)}`);
  if (!attempt.allowed) return rateLimited(attempt.retryAfterMs);

  const result = confirmEmailChange((await params).token);
  if (!result.ok) return result.reason === "taken" ? apiError("bad_request", { email: "taken" }) : apiError("not_found");
  return NextResponse.json({ ok: true, email: result.account.email });
}
