import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/http";
import { updatesInfo } from "@/lib/updatesInfo";

/** What runs, what's out, what happened, and whether this instance can update itself. */
export async function GET(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true });
  if (denied) return denied;
  return NextResponse.json(await updatesInfo());
}
