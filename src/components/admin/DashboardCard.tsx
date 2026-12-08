"use client";

import { useEffect, useState } from "react";
import { SupportCard } from "@/components/support/SupportCard";
import type { SupportLink } from "@/lib/support";
import { readSupportMemory, supportCardAllowed, type SupportMoment } from "@/lib/supportPrompt";
import { AnonymousStatsCard } from "./AnonymousStatsCard";

/**
 * The dashboard's one card at most, at the end of the page: the support card
 * when its moment came and this browser hasn't put it off, otherwise the
 * anonymous statistics notice when the server allows it. The support
 * card's answers live in this browser only, so the choice is made here: on
 * an instance that ran a real event, an answered support card must not hide
 * the statistics notice for ever.
 */
export function DashboardCard({ support, moment, stats }: { support: SupportLink[]; moment: SupportMoment | null; stats: boolean }) {
  // Without a support moment there is nothing to read: the statistics card renders with the page.
  const [supportShown, setSupportShown] = useState<boolean | null>(moment ? null : false);
  useEffect(() => {
    if (!moment) return;
    const now = Date.now();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
    setSupportShown(supportCardAllowed(readSupportMemory(now), now));
  }, [moment]);

  if (supportShown === null) return null;
  if (supportShown && moment) return <SupportCard links={support} moment={moment} />;
  return stats ? <AnonymousStatsCard /> : null;
}
