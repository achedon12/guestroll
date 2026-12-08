import type { TrackedPage } from "./paths";
import type { AnalyticsSettings } from "./settings";

/**
 * The browser side of the trackers. Every value sent is set here from a
 * `TrackedPage`: the trackers' own defaults (the real address, the page's
 * title, the referrer) are always overridden, and nothing else is sent:
 * no link or download tracking, no heartbeat, no user id.
 */

interface TrackerWindow {
  // An array until matomo.js arrives, then its own object with the same `push`.
  _paq?: { push: (...commands: unknown[][]) => unknown };
  umami?: { track: (payload: (defaults: Record<string, unknown>) => Record<string, unknown>) => unknown };
}

/** Do Not Track or Global Privacy Control, as the browser reports them. */
export function privacySignal(nav: Navigator = navigator, win: Window = window): boolean {
  const n = nav as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  const w = win as Window & { doNotTrack?: string };
  return n.globalPrivacyControl === true || [n.doNotTrack, n.msDoNotTrack, w.doNotTrack].some((value) => value === "1" || value === "yes");
}

let scriptAdded = false;
// The tracker this page started with. Settings changed by an owner meanwhile
// take effect on the next full load: hits never go to a half-switched tracker.
let loadedWith: string | null = null;
// Only the first page view of a page load may carry the referrer.
let firstView = true;
// Hits that wait for Umami's script to arrive.
let umamiQueue: { page: TrackedPage; referrer: string }[] = [];

function addScript(src: string, attributes: Record<string, string> = {}, onLoad?: () => void) {
  if (scriptAdded) return;
  scriptAdded = true;
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  script.defer = true;
  script.referrerPolicy = "no-referrer";
  for (const [name, value] of Object.entries(attributes)) script.setAttribute(name, value);
  if (onLoad) script.addEventListener("load", onLoad);
  document.head.appendChild(script);
}

function matomo(settings: AnalyticsSettings, page: TrackedPage, referrer: string) {
  const w = window as unknown as TrackerWindow;
  const paq = (w._paq ??= [] as unknown[][]);
  if (!scriptAdded) {
    // POST: when it can't use sendBeacon, Matomo then falls back to a request the
    // page's policy allows (connect-src), not to an image the policy refuses.
    paq.push(
      ["disableCookies"],
      ["setDoNotTrack", true],
      ["setRequestMethod", "POST"],
      // Premium plugins a Matomo server may bundle into matomo.js record the real
      // address and the page's content (heatmaps and sessions, forms, media
      // addresses with the event's slug, error stacks with page addresses):
      // off, whatever the server has.
      ["HeatmapSessionRecording::disable"],
      ["CrashAnalytics::disable"],
      ["FormAnalytics::disableFormAnalytics"],
      ["MediaAnalytics::disableMediaAnalytics"],
      ["setTrackerUrl", `${settings.url}/matomo.php`],
      ["setSiteId", settings.siteId],
    );
    addScript(`${settings.url}/matomo.js`);
  }
  paq.push(["setReferrerUrl", referrer], ["setCustomUrl", `${location.origin}${page.path}`], ["setDocumentTitle", page.title], ["trackPageView"]);
}

function sendUmami(page: TrackedPage, referrer: string) {
  (window as unknown as TrackerWindow).umami?.track((defaults) => ({ ...defaults, url: page.path, title: page.title, referrer }));
}

function umami(settings: AnalyticsSettings, page: TrackedPage, referrer: string) {
  if ((window as unknown as TrackerWindow).umami) return sendUmami(page, referrer);
  // A script that never arrives (blocked, tracker down) doesn't make the queue grow for ever.
  if (umamiQueue.length < 20) umamiQueue.push({ page, referrer });
  addScript(
    `${settings.url}/script.js`,
    { "data-website-id": settings.siteId, "data-host-url": settings.url, "data-auto-track": "false", "data-do-not-track": "true" },
    () => {
      for (const hit of umamiQueue) sendUmami(hit.page, hit.referrer);
      umamiQueue = [];
    },
  );
}

/**
 * Plausible's own script always sends `document.referrer`, which can be the
 * full address of the previous page of this instance. Its Events API takes
 * the same hit with a referrer of our choosing, so no script is loaded.
 */
function plausible(settings: AnalyticsSettings, page: TrackedPage, referrer: string) {
  const body = JSON.stringify({ name: "pageview", url: `${location.origin}${page.path}`, domain: settings.siteId, referrer: referrer || null });
  void fetch(`${settings.url}/api/event`, {
    method: "POST",
    body,
    // text/plain, like Plausible's script: no preflight, and Plausible reads the JSON all the same.
    headers: { "Content-Type": "text/plain" },
    mode: "no-cors",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    keepalive: true,
  }).catch(() => {});
}

/**
 * Sends one page view. `referrer` is already reduced to another site's origin,
 * or empty; it only goes with the first page view of the page load.
 */
export function trackPageView(settings: AnalyticsSettings, page: TrackedPage, firstReferrer: string): void {
  const key = `${settings.provider}|${settings.url}|${settings.siteId}`;
  loadedWith ??= key;
  if (loadedWith !== key) return;
  const referrer = firstView ? firstReferrer : "";
  firstView = false;
  if (settings.provider === "matomo") matomo(settings, page, referrer);
  else if (settings.provider === "umami") umami(settings, page, referrer);
  else plausible(settings, page, referrer);
}
