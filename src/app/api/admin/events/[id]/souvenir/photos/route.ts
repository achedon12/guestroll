import { NextResponse } from "next/server";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { addToSouvenir } from "@/lib/souvenir";
import { SOUVENIR_SIZE } from "@/lib/souvenir/select";
import { souvenirState } from "@/lib/souvenir/page";

/** `{ ids: [...] }`: adds the hosts' picks at the end of the album, pinned. Only visible photos of this event are taken. */
export async function POST(request: Request, { params }: RouteContext<"/api/admin/events/[id]/souvenir/photos">) {
  const { admin, event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const ids = (json.body as { ids?: unknown } | undefined)?.ids;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > SOUVENIR_SIZE.max || !ids.every((id) => typeof id === "string")) return apiError("bad_request", { ids: "invalid" });
  const added = addToSouvenir(event.id, ids);
  return NextResponse.json({ added, souvenir: souvenirState(event, { admin: admin.scope }) });
}
