"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import type { AnalyticsSettings } from "@/lib/analytics/settings";

/**
 * The instance's web analytics, rendered by the root layout only when an
 * owner turned them on, on a page that may hold them (never the booth or the
 * wall, in a public demo only when its operator set them in the environment,
 * never for a visitor whose browser sends Do Not Track or Global Privacy
 * Control). The tracker's code is a separate
 * chunk fetched after the page is shown; one page view per address,
 * client-side navigations included.
 */
export function Analytics({ settings }: { settings: AnalyticsSettings }) {
  const pathname = usePathname();
  useEffect(() => {
    void import("@/lib/analytics/browser").then(({ pageView }) => pageView(settings, pathname)).catch(() => {});
  }, [pathname, settings]);
  return null;
}
