import { NextResponse } from "next/server";
import { apiError, readJson, requireAdmin } from "@/lib/http";
import {
  clearLibrarySettings,
  librarySettingsForForm,
  movesDestination,
  needsSecret,
  parseImmichBody,
  parseWebdavBody,
  saveImmichSettings,
  saveWebdavSettings,
} from "@/lib/library/settings";
import { forgetDestination } from "@/lib/library/sync";
import { isLibraryDestination } from "@/lib/library/types";

type Context = RouteContext<"/api/admin/library/[destination]">;

export async function GET(request: Request, { params }: Context) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  if (!isLibraryDestination((await params).destination)) return apiError("not_found");
  return NextResponse.json({ library: librarySettingsForForm() });
}

/**
 * Immich `{ url, apiKey }`, WebDAV `{ url, user, password, folder }`. An empty
 * secret keeps the saved one, for the same server (and account) only.
 */
export async function PUT(request: Request, { params }: Context) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  const { destination } = await params;
  if (!isLibraryDestination(destination)) return apiError("not_found");
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body;
  if (destination === "immich") {
    const parsed = parseImmichBody(body);
    if ("errors" in parsed) return apiError("bad_request", parsed.errors);
    if (needsSecret("immich", parsed.value) || (!parsed.value.apiKey && !librarySettingsForForm().immich?.hasApiKey)) return apiError("bad_request", { apiKey: "required" });
    if (movesDestination("immich", parsed.value)) forgetDestination("immich");
    saveImmichSettings(parsed.value);
  } else {
    const parsed = parseWebdavBody(body);
    if ("errors" in parsed) return apiError("bad_request", parsed.errors);
    if (needsSecret("webdav", parsed.value) || (!parsed.value.password && !librarySettingsForForm().webdav?.hasPassword)) return apiError("bad_request", { password: "required" });
    if (movesDestination("webdav", parsed.value)) forgetDestination("webdav");
    saveWebdavSettings(parsed.value);
  }
  return NextResponse.json({ library: librarySettingsForForm() });
}

/** Disconnects the destination: its saved secret goes, and what the sync knew about it. */
export async function DELETE(request: Request, { params }: Context) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  const { destination } = await params;
  if (!isLibraryDestination(destination)) return apiError("not_found");
  clearLibrarySettings(destination);
  forgetDestination(destination);
  return NextResponse.json({ library: librarySettingsForForm() });
}
