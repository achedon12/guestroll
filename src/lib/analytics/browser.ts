import { privacySignal, trackPageView } from "./client";
import { classifyPath, referrerFor, trackedPage } from "./paths";
import type { AnalyticsSettings } from "./settings";

/**
 * What the root layout's `Analytics` component runs on each address, loaded
 * on demand: pages with analytics off never download this module.
 */

// The page the document was opened on decides for its whole life: the booth,
// the wall or an invitation never load a tracker, even after a client-side
// navigation (their security policy doesn't allow it anyway).
let inert: boolean | null = null;
// A refresh of the page's data renders the layout again: still the same page view.
let last: string | null = null;

/** One page view for `pathname`, unless it is out of scope, the same as the last one, or the visitor opted out. */
export function pageView(settings: AnalyticsSettings, pathname: string): void {
  inert ??= classifyPath(window.location.pathname) === "never" || privacySignal();
  if (inert || last === pathname) return;
  last = pathname;
  const page = trackedPage(pathname, settings.scope);
  // Another site's origin at most, and only with the page load's first page view (trackPageView).
  if (page) trackPageView(settings, page, referrerFor(document.referrer, window.location.origin));
}
