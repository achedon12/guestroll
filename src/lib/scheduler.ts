import "server-only";
import { config } from "@/lib/config";
import { endEvent, eventStorageAlerts, eventsToEnd, failedLoginAlert, pendingPhotoAlerts, storageAlert } from "@/lib/mail/automation";
import { processOutbox } from "@/lib/mail/outbox";
import { mailEnabled } from "@/lib/mail/settings";
import { processWebhooks } from "@/lib/webhooks/queue";
import { cleanTempFiles } from "@/lib/backup";
import { analysePending } from "@/lib/images/backfill";
import { runNudityQueue } from "@/lib/moderation/queue";
import { runExports } from "@/lib/cloud/export";
import { enqueueAutomatic, runLibrarySync } from "@/lib/library/sync";
import { runBooks } from "@/lib/book";
import { runRetention } from "@/lib/retention";
import { maybeCheckForUpdate } from "@/lib/updates";
import { maybeSendStats } from "@/lib/anonymousStats/server";
import { purgeFaces, runFaceIndexing } from "@/lib/faces";

/** One pass of everything time-based. Exported for tests and the admin's "run now". */
export async function tick(now = Date.now()): Promise<void> {
  for (const event of eventsToEnd(now)) endEvent(event, now);
  pendingPhotoAlerts(now);
  eventStorageAlerts();
  failedLoginAlert(now);
  await storageAlert(now);
  await runRetention(now);
  await cleanTempFiles();
  await analysePending();
  // Photo books queued before a restart, or left by one: written in the background, never awaited.
  void runBooks();
  // Face prints the rules no longer allow go first, whatever the instance's settings
  // (FACE_SEARCH turned off deletes them here); then indexing, in the background.
  purgeFaces(now);
  void runFaceIndexing().catch((error) => console.error("[faces]", error));
  // Not awaited: the queue drains in the background, one photo at a time.
  void runNudityQueue().catch((error) => console.error("[moderation]", error));
  // A public demo sends nothing out: queued mails and webhooks stay queued, reset at night.
  if (config.demo.enabled) return;
  // Mails are queued even without SMTP, so configuring it later still delivers them.
  if (mailEnabled()) await processOutbox(undefined, now);
  await maybeCheckForUpdate(now);
  // Anonymous statistics (on by default in production), at most once a day; not awaited: a slow receiver never holds the tick.
  void maybeSendStats(now).catch(() => {});
  void runExports();
  // Newly published photos of the events syncing to a photo library, then what is due (retries included).
  enqueueAutomatic(now);
  void runLibrarySync().catch((error) => console.error("[library]", (error as Error).message));
  await processWebhooks(undefined, now);
}

const globalForScheduler = globalThis as unknown as { guestrollScheduler?: NodeJS.Timeout };

/** Started once per process from instrumentation.ts. */
export function startScheduler(): void {
  if (globalForScheduler.guestrollScheduler || config.schedulerIntervalMs === 0) return;
  const run = () =>
    tick().catch((error) => {
      console.error("[scheduler]", error);
    });
  globalForScheduler.guestrollScheduler = setInterval(run, config.schedulerIntervalMs);
  globalForScheduler.guestrollScheduler.unref();
  setTimeout(run, 5_000).unref();
}
