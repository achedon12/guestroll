import { NextResponse } from "next/server";
import { ensureGuestId, getGuestSession } from "@/lib/auth/session";
import { getEventBySlug } from "@/lib/events";
import { apiError, rateLimited, readJson } from "@/lib/http";
import { limiters } from "@/lib/security/limiters";
import { isSameOrigin } from "@/lib/security/request";
import { parseGuestName } from "@/lib/validation";

/** Stores the name a guest signs their photos with. Kept in the cookie, not the database. */
export async function POST(request: Request, { params }: RouteContext<"/api/e/[slug]/guest">) {
  if (!isSameOrigin(request)) return apiError("forbidden");
  const event = getEventBySlug((await params).slug);
  if (!event) return apiError("not_found");

  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body as { name?: unknown } | undefined;
  const name = parseGuestName(body?.name);
  if (!name) return apiError("bad_request", { name: "required" });

  const session = await getGuestSession();
  const guestId = ensureGuestId(session, request, event.id);
  if (typeof guestId !== "string") return rateLimited(guestId.retryAfterMs);
  const check = limiters.guestName.consume(guestId);
  if (!check.allowed) return rateLimited(check.retryAfterMs);
  session.name = name;
  await session.save();
  return NextResponse.json({ name });
}
