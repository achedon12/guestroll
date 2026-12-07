import "server-only";
import { config } from "@/lib/config";
import { updaterStatus } from "@/lib/updater";
import { availableUpdate, currentVersion, latestKnown, updateHistory } from "@/lib/updates";

/** What runs, what's out, what happened, and whether this instance can update itself: the system page and `GET /api/admin/updates`. */
export async function updatesInfo() {
  const latest = latestKnown();
  return {
    current: currentVersion(),
    latest: latest ? { version: latest.version, url: latest.url, publishedAt: latest.publishedAt, checkedAt: latest.checkedAt } : null,
    available: availableUpdate(),
    checkEnabled: config.updateCheck,
    history: updateHistory(),
    updater: await updaterStatus(),
  };
}
