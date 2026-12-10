import { NextResponse } from "next/server";
import { requireEventAdmin } from "@/lib/http";
import { analysePending } from "@/lib/images/backfill";
import { nudityAvailable } from "@/lib/moderation/nudity";
import { queueEventPhotos, runNudityQueue, uncheckedPhotos, waitingForAnalysis } from "@/lib/moderation/queue";
import { readAutoModeration } from "@/lib/moderation/settings";
import type { EventRow } from "@/lib/db/schema";

type Context = RouteContext<"/api/admin/events/[id]/review">;

/**
 * The automatic moderation's progress on this event: `waiting` photos still to
 * analyse, `unchecked` photos sent before the nudity check was on (what
 * "Analyse existing photos" would queue).
 */
function status(event: EventRow) {
  const nudity = readAutoModeration(event.autoModeration).nudity !== "off" && nudityAvailable();
  const waiting = waitingForAnalysis(event.id);
  return { waiting: waiting.nudity + waiting.quality, unchecked: (nudity ? uncheckedPhotos(event.id) : 0) + waiting.quality, nudity };
}

export async function GET(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  return NextResponse.json(status(event), { headers: { "Cache-Control": "private, no-store" } });
}

// One backfill per event at a time: a second click joins the first.
const backfills = new Map<string, Promise<void>>();

async function backfill(eventId: string) {
  // A few at a time, so the scheduler's own pass and the uploads get their turn.
  while ((await analysePending(10, eventId)) > 0) await new Promise((resolve) => setTimeout(resolve, 50));
}

/** "Analyse existing photos": the event's photos the checks haven't seen yet, in the background. */
export async function POST(request: Request, { params }: Context) {
  const { event, denied } = await requireEventAdmin(request, (await params).id);
  if (denied) return denied;
  if (readAutoModeration(event.autoModeration).nudity !== "off") queueEventPhotos(event.id);
  if (!backfills.has(event.id)) {
    backfills.set(
      event.id,
      backfill(event.id)
        .catch((error) => console.error("[moderation] analysis failed", error))
        .finally(() => backfills.delete(event.id)),
    );
  }
  void runNudityQueue().catch((error) => console.error("[moderation]", error));
  return NextResponse.json(status(event), { status: 202 });
}
