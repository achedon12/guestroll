import { NextResponse } from "next/server";
import { forgetContact, getContactById, readContactToken } from "@/lib/contacts";
import { apiError } from "@/lib/http";
import { isSameOrigin } from "@/lib/security/request";

/**
 * "Delete my email address", from the link in a guest's email. A POST from the
 * page it opens, never the GET itself: mail scanners open every link of a
 * message, and must not delete anything doing so. Answers the same whether the
 * address was still there or already gone.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/unsubscribe/[token]">) {
  if (!isSameOrigin(request)) return apiError("forbidden");
  const id = readContactToken((await params).token);
  if (!id) return apiError("not_found");
  const contact = getContactById(id);
  if (contact) forgetContact(contact);
  return NextResponse.json({ ok: true });
}
