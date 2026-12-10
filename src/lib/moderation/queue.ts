import "server-only";
import { and, asc, count, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { events, photos } from "@/lib/db/schema";
import { hammingDistance } from "@/lib/images/analysis";
import { imageQueueBusy } from "@/lib/images/process";
import { eventBlurThreshold, getPhoto } from "@/lib/photos";
import { storage } from "@/lib/storage";
import { photoKey } from "@/lib/storage/files";
import { checkNudity, nudityAvailable } from "./nudity";
import { levelFor, photoFlags } from "./reasons";
import { readAutoModeration } from "./settings";

/**
 * The background queue of the nudity check. The queue itself is in the
 * database (`nudity_check = 'queued'`), so a restart loses nothing; this
 * process drains it one photo at a time, photos set aside first (their guests
 * wait), newest first. Uploads come first: while photos are being processed,
 * it waits (a few seconds at most), and it reads the 1600 px display copy,
 * never the original. Memory stays bounded: one photo in flight, the model's
 * thread ended when idle (see nudity.ts).
 */

const YIELD_MS = 200;
const MAX_WAIT_MS = 5_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function makeWayForUploads() {
  for (let waited = 0; imageQueueBusy() && waited < MAX_WAIT_MS; waited += YIELD_MS) await sleep(YIELD_MS);
}

let draining: Promise<number> | null = null;

/** Starts draining the queue unless it already is; resolves with how many photos this run checked. */
export function runNudityQueue(): Promise<number> {
  if (!nudityAvailable()) return Promise.resolve(0);
  draining ??= drain().finally(() => {
    draining = null;
  });
  return draining;
}

async function drain(): Promise<number> {
  let checked = 0;
  for (;;) {
    const next = getDb()
      .select({ id: photos.id, eventId: photos.eventId, autoModeration: events.autoModeration })
      .from(photos)
      .innerJoin(events, eq(events.id, photos.eventId))
      .where(eq(photos.nudityCheck, "queued"))
      .orderBy(desc(photos.held), desc(photos.createdAt), asc(photos.id))
      .limit(1)
      .get();
    if (!next) return checked;
    // Turned off since: nothing to check, and nothing to hold for.
    if (readAutoModeration(next.autoModeration).nudity === "off") {
      getDb().update(photos).set({ nudityCheck: null }).where(eq(photos.id, next.id)).run();
      settleHeld(next.id);
      continue;
    }
    await makeWayForUploads();
    const file = await storage()
      .read(photoKey(next.eventId, next.id, "display"))
      .catch(() => null);
    let score: number | null = null;
    if (file) {
      try {
        score = await checkNudity(file);
      } catch (error) {
        // The model itself failed (not this photo): stop here, the next tick tries again.
        console.error("[moderation] nudity check failed", error);
        return checked;
      }
    }
    getDb()
      .update(photos)
      .set(score === null ? { nudityCheck: "failed" } : { nudity: score, nudityCheck: "done" })
      .where(and(eq(photos.id, next.id), eq(photos.nudityCheck, "queued")))
      .run();
    settleHeld(next.id);
    checked++;
  }
}

/**
 * A photo set aside while its checks ran: shown once none of the checks that
 * hold flags it. One whose nudity check failed stays aside, for the hosts.
 * The hosts' own decision (approve, hide, keep) already cleared `held`.
 */
export function settleHeld(photoId: string): void {
  const photo = getPhoto(photoId);
  if (!photo || !photo.held || photo.status !== "pending" || photo.nudityCheck === "queued") return;
  const event = getDb().select({ autoModeration: events.autoModeration }).from(events).where(eq(events.id, photo.eventId)).get();
  if (!event) return;
  const settings = readAutoModeration(event.autoModeration);
  const root = photo.duplicateOf ? getPhoto(photo.duplicateOf) : undefined;
  const duplicateDistance = root && root.status !== "hidden" && root.hash && photo.hash ? hammingDistance(photo.hash, root.hash) : null;
  const flags = photoFlags({ ...photo, duplicateDistance }, settings, eventBlurThreshold(photo.eventId));
  if (levelFor(flags, settings) === "hold") return;
  if (settings.nudity === "hold" && photo.nudityCheck === "failed") return;
  getDb()
    .update(photos)
    .set({ status: "visible", held: false })
    .where(and(eq(photos.id, photo.id), eq(photos.held, true), eq(photos.status, "pending")))
    .run();
}

/** Photos of the event waiting for a check: the nudity queue, and the analysis of photos sent before it existed. */
export function waitingForAnalysis(eventId: string): { nudity: number; quality: number } {
  const db = getDb();
  const nudity = db.select({ n: count() }).from(photos).where(and(eq(photos.eventId, eventId), eq(photos.nudityCheck, "queued"))).get()?.n ?? 0;
  const quality = db.select({ n: count() }).from(photos).where(and(eq(photos.eventId, eventId), isNull(photos.brightness), isNull(photos.mediaType))).get()?.n ?? 0;
  return { nudity, quality };
}

/** Photos of the event never checked for nudity: what "Analyse existing photos" would queue. */
export function uncheckedPhotos(eventId: string): number {
  return (
    getDb()
      .select({ n: count() })
      .from(photos)
      .where(and(eq(photos.eventId, eventId), isNull(photos.nudityCheck), isNull(photos.mediaType)))
      .get()?.n ?? 0
  );
}

/** Queues the event's photos never checked for nudity (when the check is on): returns how many. */
export function queueEventPhotos(eventId: string): number {
  if (!nudityAvailable()) return 0;
  return getDb()
    .update(photos)
    .set({ nudityCheck: "queued" })
    .where(and(eq(photos.eventId, eventId), isNull(photos.nudityCheck), isNull(photos.mediaType)))
    .run().changes;
}
