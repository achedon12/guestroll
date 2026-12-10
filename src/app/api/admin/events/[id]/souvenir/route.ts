import { NextResponse } from "next/server";
import { getEventById } from "@/lib/events";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { generateSouvenir, updateSouvenirSettings } from "@/lib/souvenir";
import { parseSouvenirSettings } from "@/lib/souvenir/input";
import { souvenirState } from "@/lib/souvenir/page";

type Context = RouteContext<"/api/admin/events/[id]/souvenir">;

/** The souvenir album as the hosts edit it: its photos, its settings, its link and how the emails went. */
export async function GET(request: Request, { params }: Context) {
  const { admin, event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  return NextResponse.json({ souvenir: souvenirState(event, { admin: admin.scope }) }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Computes the selection (again): pinned photos stay where they are, removed ones stay out. */
export async function POST(request: Request, { params }: Context) {
  const { admin, event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  generateSouvenir(event);
  return NextResponse.json({ souvenir: souvenirState(getEventById(event.id)!, { admin: admin.scope }) });
}

/** `{ message?, autoSend?, size?, videos? }`: the album's settings, each one optional. */
export async function PATCH(request: Request, { params }: Context) {
  const { admin, event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const parsed = parseSouvenirSettings(json.body);
  if (!parsed.ok) return apiError("bad_request", parsed.errors);
  const updated = updateSouvenirSettings(event.id, parsed.value);
  if (!updated) return apiError("not_found");
  return NextResponse.json({ souvenir: souvenirState(updated, { admin: admin.scope }) });
}
