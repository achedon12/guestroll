import { NextResponse } from "next/server";
import { forgetContact, getContactById, readContactToken } from "@/lib/contacts";
import { apiError } from "@/lib/http";
import { isSameOrigin } from "@/lib/security/request";

/**
 * "Delete my email address", from the link in a guest's email. A POST from the
 * page it opens, never the GET itself: mail scanners open every link of a
 * message, and must not delete anything doing so. Answers the same whether the
 * address was still there or already gone. The page's plain form (no
 * JavaScript) gets a redirect back to it, which then says it's done; the
 * page's script gets JSON.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/unsubscribe/[token]">) {
  if (!isSameOrigin(request)) return apiError("forbidden");
  const { token } = await params;
  const id = readContactToken(token);
  if (!id) return apiError("not_found");
  const contact = getContactById(id);
  if (contact) forgetContact(contact);
  const fromForm = (request.headers.get("content-type") ?? "").startsWith("application/x-www-form-urlencoded");
  // A relative Location: right behind any proxy, whatever host the server sees.
  if (fromForm) return new NextResponse(null, { status: 303, headers: { Location: `/unsubscribe/${encodeURIComponent(token)}` } });
  return NextResponse.json({ ok: true });
}
