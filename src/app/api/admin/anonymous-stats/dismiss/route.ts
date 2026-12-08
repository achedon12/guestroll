import { NextResponse } from "next/server";
import { dismissStatsPrompt } from "@/lib/anonymousStats/server";
import { requireAdmin } from "@/lib/http";

/** "No thanks" on the dashboard's suggestion card: it never shows again. */
export async function POST(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  dismissStatsPrompt();
  return NextResponse.json({ ok: true });
}
