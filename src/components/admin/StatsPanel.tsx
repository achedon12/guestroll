"use client";

import { useT } from "@/components/I18nProvider";
import { Card, CardTitle } from "@/components/ui";
import type { Stats } from "@/lib/stats";
import type { Challenge } from "@/lib/challenges";
import { ChallengeStats } from "./ChallengeStats";
import { CoverageStats, coverageRows } from "./CoverageStats";
import { NO_MOMENT } from "@/lib/moments";
import { MostLoved } from "./MostLoved";
import { StatGrid } from "./StatGrid";
import { TopGuests } from "./TopGuests";
import { UploadsChart } from "./UploadsChart";

export function StatsPanel({
  eventId,
  stats,
  locale,
  challenges = [],
  moments = [],
  spots = [],
  links,
  hearts = false,
  maxStorageMb,
}: {
  /** The event takes guests' hearts: their card shows even before the first one. */
  hearts?: boolean;
  /** One event's storage limit, 0 without one. */
  maxStorageMb?: number;
  eventId?: string;
  stats: Stats;
  locale: string;
  challenges?: Challenge[];
  /** The programme, in order: the "Photos per moment" card lists every moment, empty ones included. */
  moments?: { id: string; label: string }[];
  /** The table QR codes, in the hosts' order. */
  spots?: { id: string; label: string }[];
  /** Figures that lead somewhere (the dashboard's pending count). */
  links?: Partial<Record<keyof Stats["totals"], string>>;
}) {
  const t = useT();
  return (
    <div className="space-y-4">
      <StatGrid totals={stats.totals} locale={locale} links={links} maxStorageMb={maxStorageMb} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardTitle className="mb-4">{t("admin.uploadsSeries")}</CardTitle>
          <UploadsChart series={stats.series} />
          {eventId && (
            <a className="mt-4 inline-block text-sm underline" href={`/api/admin/stats?eventId=${encodeURIComponent(eventId)}&format=csv`} download>
              {t("admin.stats.downloadCsv")}
            </a>
          )}
        </Card>
        <Card>
          <CardTitle className="mb-4">{t("admin.topGuests")}</CardTitle>
          <TopGuests guests={stats.topGuests} />
        </Card>
        {stats.reactions && (hearts || stats.reactions.total > 0) && (
          <Card className="lg:col-span-3">
            <CardTitle className="mb-4">{t("admin.reactions.title")}</CardTitle>
            <MostLoved reactions={stats.reactions} />
          </Card>
        )}
        {challenges.length > 0 && (
          <Card className="lg:col-span-3">
            <CardTitle className="mb-4">{t("admin.challenges.statsTitle")}</CardTitle>
            <ChallengeStats challenges={challenges} counts={stats.challenges} />
          </Card>
        )}
        {moments.length > 0 && (
          <Card className="lg:col-span-3">
            <CardTitle className="mb-4">{t("admin.stats.byMomentTitle")}</CardTitle>
            <CoverageStats rows={coverageRows(moments, stats.moments, { id: NO_MOMENT, label: t("admin.moments.none") })} />
          </Card>
        )}
        {spots.length > 0 && (
          <Card className="lg:col-span-3">
            <CardTitle className="mb-4">{t("admin.spots.statsTitle")}</CardTitle>
            {/* Photos sent from no place: the main code, or a place deleted since. */}
            <CoverageStats rows={coverageRows(spots, stats.spots, { id: null, label: t("admin.spots.noSpot") })} />
          </Card>
        )}
      </div>
    </div>
  );
}
