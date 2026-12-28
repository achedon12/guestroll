import { NextResponse } from "next/server";
import { activeDestination, disconnectGoogleDrive, googleDriveForForm, parseGoogleDriveBody, saveGoogleDriveOptions } from "@/lib/cloud/destination";
import { apiError, readJson, requireAdmin } from "@/lib/http";

const state = () => ({ google: googleDriveForForm(), destination: activeDestination() });

/** `{ google: { available, connected, email, folder, autoExport }, destination }`: never the token. */
export async function GET(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  return NextResponse.json(state());
}

/** `{ folder, autoExport }`: saves them and makes Google Drive the destination (connected first, from /connect). */
export async function PUT(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const parsed = parseGoogleDriveBody(json.body);
  if ("errors" in parsed) return apiError("bad_request", parsed.errors);
  if (!googleDriveForForm().connected) return apiError("bad_request", { google: "not_connected" });
  saveGoogleDriveOptions(parsed.value);
  return NextResponse.json(state());
}

/** Disconnects: the token is revoked at Google and deleted here. */
export async function DELETE(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true, notInDemo: true });
  if (denied) return denied;
  await disconnectGoogleDrive();
  return NextResponse.json(state());
}
