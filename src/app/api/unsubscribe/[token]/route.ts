import { NextResponse } from "next/server";
import { forgetContact, getContactById, readContactToken } from "@/lib/contacts";
import { apiError } from "@/lib/http";
import { isSameOrigin } from "@/lib/security/request";

/**
 * "Delete my email address", from the link in a guest's email. A POST from the
 * page it opens, never the GET itself: mail scanners open every link of a
 * message, and must not delete anything doing so. Answers the same whether the
 * address was still there or already gone. The page's plain form (no
 * JavaScript) always gets a redirect back to it, never raw JSON: the page then
 * says it's done, or that it didn't work (or "not found" for a bad token). The
 * page's script gets JSON.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/unsubscribe/[token]">) {
  const { token } = await params;
  const fromForm = (request.headers.get("content-type") ?? "").startsWith("application/x-www-form-urlencoded");
  // A relative Location: right behind any proxy, whatever host the server sees.
  const back = (refused: boolean) =>
    new NextResponse(null, { status: 303, headers: { Location: `/unsubscribe/${encodeURIComponent(token)}${refused ? "?refused=1" : ""}` } });
  if (!isSameOrigin(request)) return fromForm ? back(true) : apiError("forbidden");
  const id = readContactToken(token);
  if (!id) return fromForm ? back(false) : apiError("not_found");
  const contact = getContactById(id);
  if (contact) forgetContact(contact);
  return fromForm ? back(false) : NextResponse.json({ ok: true });
}
