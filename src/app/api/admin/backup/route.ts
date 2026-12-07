import { NextResponse } from "next/server";
import { config } from "@/lib/config";
import { backupResponse } from "@/lib/backup";
import { signalDownload } from "@/lib/downloadSignal";
import { apiError, requireAdmin } from "@/lib/http";
import { backupInfo } from "@/lib/backupInfo";

/** `?download=1` streams the backup (`?dl=`: see `signalDownload`); otherwise what it would hold, and the schedule (see `backupInfo`). */
export async function GET(request: Request) {
  const { denied } = await requireAdmin(request, { owner: true });
  const download = new URL(request.url).searchParams.get("download") === "1";
  if (denied) return download ? signalDownload(request, denied) : denied;
  if (download) {
    // A backup holds every secret of the instance: never handed out by a public demo.
    if (config.demo.enabled) return signalDownload(request, apiError("forbidden", { demo: "disabled" }));
    return signalDownload(request, await backupResponse());
  }
  // `?light=1`: everything but the storage walk (`files` and `bytes` are then
  // estimated from the database, `estimated: true`). The page refreshes with it.
  return NextResponse.json(await backupInfo({ walk: new URL(request.url).searchParams.get("light") !== "1" }));
}
