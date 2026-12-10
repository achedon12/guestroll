import { NextResponse } from "next/server";
import { config } from "@/lib/config";
import { apiError, readJson, requireEventAdmin } from "@/lib/http";
import { isConfigured } from "@/lib/library/settings";
import { listTargets, parseTargetBody, saveTarget } from "@/lib/library/sync";
import { isLibraryDestination } from "@/lib/library/types";

type Context = RouteContext<"/api/admin/events/[id]/library">;

/** Where the event's photo library sync stands, per destination. Owners only, like the destinations themselves. */
export async function GET(request: Request, { params }: Context) {
  const { admin, event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  if (admin.role !== "owner") return apiError("forbidden");
  return NextResponse.json({ targets: listTargets(event) });
}

/** `{ destination, enabled, auto, scope, videos, album }` */
export async function PUT(request: Request, { params }: Context) {
  const { admin, event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  if (admin.role !== "owner") return apiError("forbidden");
  if (config.demo.enabled) return apiError("forbidden", { demo: "disabled" });
  const json = await readJson(request);
  if (!json.ok) return json.response;
  const body = json.body as { destination?: unknown } | undefined;
  const destination = body?.destination;
  if (!isLibraryDestination(destination)) return apiError("bad_request", { destination: "invalid" });
  if (!isConfigured(destination)) return apiError("bad_request", { destination: "not_configured" });
  const parsed = parseTargetBody(destination, body);
  if ("errors" in parsed) return apiError("bad_request", parsed.errors);
  saveTarget(event.id, destination, parsed.value);
  return NextResponse.json({ targets: listTargets(event) });
}
