"use client";

import { useT } from "@/components/I18nProvider";
import { Card, CardTitle } from "@/components/ui";
import type { Stats } from "@/lib/stats";
import type { Challenge } from "@/lib/challenges";
import { ChallengeStats } from "./ChallengeStats";
import { MostLoved } from "./MostLoved";
import { StatGrid } from "./StatGrid";
import { TopGuests } from "./TopGuests";
import { UploadsChart } from "./UploadsChart";

export function StatsPanel({
  eventId,
  stats,
  locale,
  challenges = [],
  spots = [],
  unplaced = 0,
  links,
  hearts = false,
}: {
  /** The event takes guests' hearts: their card shows even before the first one. */
  hearts?: boolean;
  eventId?: string;
  stats: Stats;
  locale: string;
  challenges?: Challenge[];
  spots?: { id: string; label: string; photos: number }[];
  /** Photos sent from no place (the main code, a deleted place), hidden ones left out. */
  unplaced?: number;
  /** Figures that lead somewhere (the dashboard's pending count). */
  links?: Partial<Record<keyof Stats["totals"], string>>;
}) {
  const t = useT();
  return (
    <div className="space-y-4">
      <StatGrid totals={stats.totals} locale={locale} links={links} />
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
        {spots.length > 0 && (
          <Card className="lg:col-span-3">
            <CardTitle className="mb-4">{t("admin.spots.statsTitle")}</CardTitle>
            <ChallengeStats
              challenges={unplaced > 0 ? [...spots, { id: "", label: t("admin.spots.noSpot") }] : spots}
              counts={[...spots.map((s) => ({ id: s.id, photos: s.photos })), { id: "", photos: unplaced }]}
            />
          </Card>
        )}
      </div>
    </div>
  );
}
