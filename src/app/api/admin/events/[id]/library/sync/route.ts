import { NextResponse } from "next/server";
import { config } from "@/lib/config";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { isConfigured } from "@/lib/library/settings";
import { getTarget, listTargets, sendNow } from "@/lib/library/sync";
import { isLibraryDestination } from "@/lib/library/types";

type Context = RouteContext<"/api/admin/events/[id]/library/sync">;

/** `{ destination }`: "Send now". Queues every photo not sent yet, retries the failed ones; sent in the background. */
export async function POST(request: Request, { params }: Context) {
  const { admin, event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  if (admin.role !== "owner") return apiError("forbidden");
  if (config.demo.enabled) return apiError("forbidden", { demo: "disabled" });
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const destination = (json.body as { destination?: unknown } | undefined)?.destination;
  if (!isLibraryDestination(destination)) return apiError("bad_request", { destination: "invalid" });
  if (!isConfigured(destination)) return apiError("bad_request", { destination: "not_configured" });
  if (!getTarget(event.id, destination)?.enabled) return apiError("bad_request", { destination: "disabled" });
  const queued = sendNow(event.id, destination);
  return NextResponse.json({ queued, targets: listTargets(event) }, { status: 202 });
}
