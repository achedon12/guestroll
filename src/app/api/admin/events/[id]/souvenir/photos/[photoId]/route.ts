import { NextResponse } from "next/server";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { moveSouvenirPhoto, pinSouvenirPhoto, removeFromSouvenir } from "@/lib/souvenir";
import { souvenirState } from "@/lib/souvenir/page";

type Context = RouteContext<"/api/admin/events/[id]/souvenir/photos/[photoId]">;

/** `{ pinned }` pins or unpins it; `{ position }` moves it there (0 first) and pins it. */
export async function PATCH(request: Request, { params }: Context) {
  const { id, photoId } = await params;
  const { admin, event, denied } = await requireEventAdmin(request, id);
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body as { pinned?: unknown; position?: unknown } | undefined;
  let found: boolean;
  if (typeof body?.position === "number" && Number.isInteger(body.position) && body.position >= 0) found = moveSouvenirPhoto(event.id, photoId, body.position);
  else if (typeof body?.pinned === "boolean") found = pinSouvenirPhoto(event.id, photoId, body.pinned);
  else return apiError("bad_request", { body: "Expected pinned or position" });
  if (!found) return apiError("not_found");
  return NextResponse.json({ souvenir: souvenirState(event, { admin: admin.scope }) });
}

/** Takes the photo out of the album: computing the selection again won't bring it back. */
export async function DELETE(request: Request, { params }: Context) {
  const { id, photoId } = await params;
  const { admin, event, denied } = await requireEventAdmin(request, id);
  if (denied) return denied;
  if (!removeFromSouvenir(event.id, photoId)) return apiError("not_found");
  return NextResponse.json({ souvenir: souvenirState(event, { admin: admin.scope }) });
}
