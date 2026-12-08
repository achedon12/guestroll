import { NextResponse } from "next/server";
import { dismissStatsNotice } from "@/lib/anonymousStats/server";
import { requireAdmin } from "@/lib/http";

/** "OK" on the dashboard's notice: it never shows again. */
export async function POST(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  dismissStatsNotice();
  return NextResponse.json({ ok: true });
}
