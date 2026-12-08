"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { privacySignal, trackPageView } from "@/lib/analytics/client";
import { classifyPath, referrerFor, trackedPage } from "@/lib/analytics/paths";
import type { AnalyticsSettings } from "@/lib/analytics/settings";

/**
 * The instance's web analytics, rendered by the root layout only when an
 * owner turned them on (never in a public demo, never for a visitor whose
 * browser sends Do Not Track or Global Privacy Control). Runs after the page
 * is shown and loads the tracker asynchronously; one page view per address,
 * client-side navigations included.
 */
export function Analytics({ settings }: { settings: AnalyticsSettings }) {
  const pathname = usePathname();
  // The page the document was opened on decides for its whole life: the
  // booth, the wall or an invitation never load a tracker, even after a
  // client-side navigation (their security policy doesn't allow it anyway).
  const inert = useRef<boolean | null>(null);
  const first = useRef(true);
  // A refresh of the page's data renders the layout again: still the same page view.
  const last = useRef<string | null>(null);

  useEffect(() => {
    inert.current ??= classifyPath(window.location.pathname) === "never" || privacySignal();
    if (inert.current || last.current === pathname) return;
    last.current = pathname;
    const page = trackedPage(pathname, settings.scope);
    if (!page) return;
    // Only the first page of a visit has a referrer worth sending, and only another site's origin.
    const referrer = first.current ? referrerFor(document.referrer, window.location.origin) : "";
    first.current = false;
    trackPageView(settings, page, referrer);
  }, [pathname, settings]);

  return null;
}
