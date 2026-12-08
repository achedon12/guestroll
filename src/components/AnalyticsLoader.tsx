"use client";

import dynamic from "next/dynamic";
import type { AnalyticsSettings } from "@/lib/analytics/settings";

// The tracker's code is its own chunk, fetched only when the layout renders
// this: a page with analytics off, out of scope or on the booth downloads none of it.
const Analytics = dynamic(() => import("./Analytics").then((m) => m.Analytics), { ssr: false });

export function AnalyticsLoader({ settings }: { settings: AnalyticsSettings }) {
  return <Analytics settings={settings} />;
}
