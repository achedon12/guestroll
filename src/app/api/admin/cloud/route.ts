import { NextResponse } from "next/server";
import { activeDestination, setDestination } from "@/lib/cloud/destination";
import { clearCloudSettings, cloudNeedsPassword, cloudSettingsForForm, parseCloudBody, saveCloudSettings } from "@/lib/cloud/settings";
import { apiError, readJson, requireAdmin } from "@/lib/http";

export async function GET(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  return NextResponse.json({ cloud: cloudSettingsForForm() });
}

/** `{ url, user, password, folder, autoExport }`; an empty password keeps the saved one for the same server and account. */
export async function PUT(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const parsed = parseCloudBody(json.body);
  if ("errors" in parsed) return apiError("bad_request", parsed.errors);
  if (cloudNeedsPassword(parsed.value)) return apiError("bad_request", { password: "required" });
  saveCloudSettings(parsed.value);
  // Saving the WebDAV settings picks WebDAV as the destination (Google Drive stays connected, unused).
  setDestination("webdav");
  return NextResponse.json({ cloud: cloudSettingsForForm(), destination: activeDestination() });
}

export async function DELETE(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  clearCloudSettings();
  return NextResponse.json({ ok: true, destination: activeDestination() });
}
