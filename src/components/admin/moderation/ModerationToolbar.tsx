"use client";

import { ChevronDown, Download, Keyboard } from "lucide-react";
import type { ReactNode } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { buttonClass, SegmentedControl, Select, StatusMessage } from "@/components/ui";
import type { Challenge } from "@/lib/challenges";
import type { PhotoCounts } from "@/lib/photos";
import { NO_SPOT } from "@/lib/constants";
import { NO_MOMENT } from "@/lib/moments";
import { useDownload } from "../DownloadButton";
import { Menu } from "./Menu";
import type { PhotoFilter } from "./useAdminPhotos";

const FILTERS: PhotoFilter[] = ["all", "pending", "visible", "hidden", "favorites", "loved", "captions", "blurry", "duplicates"];
// Shown once they hold something (or while picked): most events never have a heart or a caption to approve.
const WHEN_ANY: ReadonlySet<PhotoFilter> = new Set(["loved", "captions"]);
const SHORTCUTS = ["arrows", "select", "range", "open", "approve", "hide", "favorite", "delete", "clear", "caption"] as const;

interface ModerationToolbarProps {
  eventId: string;
  filter: PhotoFilter;
  counts: PhotoCounts | null;
  onFilter: (filter: PhotoFilter) => void;
  challenges: Challenge[];
  challengeId: string;
  onChallenge: (id: string) => void;
  /** The places, each with its photos (hidden ones left out): the counts until the list brings its own. */
  spots: { id: string; label: string; photos: number }[];
  /** Photos sent from no place, hidden ones left out. */
  unplaced: number;
  /** Place id (or `none`) → photos under the status tab and the challenge, as the list counts them. */
  placeCounts?: Record<string, number> | null;
  spotId: string;
  onSpot: (id: string) => void;
  /** The programme's moments, earliest first; empty without one (no filter then). */
  moments?: { id: string; label: string }[];
  /** Moment id (or `none`) → photos under the other filters. */
  momentCounts?: Record<string, number> | null;
  momentId?: string;
  onMoment?: (id: string) => void;
  /** Import, select all: the actions next to the download menu. */
  children: ReactNode;
}

/** Filters (with their counts) on the left; import, selection and downloads on the right. */
export function ModerationToolbar({ eventId, filter, counts, onFilter, challenges, challengeId, onChallenge, spots, unplaced, placeCounts, spotId, onSpot, moments = [], momentCounts, momentId = "", onMoment, children }: ModerationToolbarProps) {
  const t = useT();
  const locale = useLocale();
  const archive = `/api/admin/events/${eventId}/archive`;
  // The ZIP of a big event takes a moment to start: say so, and don't start it twice.
  const download = useDownload({ not_found: t("admin.downloadState.zipEmpty") });
  const preparing = download.state.phase === "preparing";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          composite
          role="tabs"
          name={t("admin.tabs.photos")}
          value={filter}
          options={FILTERS.filter((f) => !WHEN_ANY.has(f) || filter === f || (counts?.[f] ?? 0) > 0)}
          label={(f) => (counts ? `${t(`admin.moderation.${f}`)} ${counts[f].toLocaleString(locale)}` : t(`admin.moderation.${f}`))}
          onChange={onFilter}
          className="tabular-nums"
        />
        <div className="flex flex-wrap items-center gap-2">
          {/* Always in the page, so "preparing" then "started" are announced. */}
          <p role="status" className={`empty:absolute text-sm ${download.state.phase === "done" ? "font-medium text-ok" : "text-ink-muted"}`}>
            {preparing ? t("admin.downloadState.preparingZip") : download.state.phase === "done" && download.state.ok ? download.state.text : ""}
          </p>
          {children}
          <Menu
            label={t("admin.moderation.download")}
            triggerClassName={buttonClass("secondary", "sm")}
            trigger={
              <>
                <Download className="size-4" aria-hidden />
                {t("admin.moderation.download")}
                <ChevronDown className="size-4 text-ink-muted" aria-hidden />
              </>
            }
            items={[
              { label: t("admin.moderation.downloadZip"), onSelect: () => download.start(archive), disabled: preparing },
              ...((counts?.favorites ?? 0) > 0 ? [{ label: t("admin.moderation.downloadFavorites"), onSelect: () => download.start(`${archive}?favorites=1`), disabled: preparing }] : []),
            ]}
          />
        </div>
      </div>
      <StatusMessage message={download.state.phase === "done" && !download.state.ok ? download.state : undefined} />
      {(challenges.length > 0 || spots.length > 0 || moments.length > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {challenges.length > 0 && (
            <Select aria-label={t("admin.challenges.filter")} value={challengeId} onChange={(e) => onChallenge(e.target.value)} className="h-8 w-auto max-w-56 py-1 text-sm">
              <option value="">{t("admin.challenges.allChallenges")}</option>
              {challenges.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
          )}
          {spots.length > 0 && (
            <Select aria-label={t("admin.spots.filter")} value={spotId} onChange={(e) => onSpot(e.target.value)} className="h-8 w-auto max-w-56 py-1 text-sm">
              <option value="">{t("admin.spots.allSpots")}</option>
              {spots.map((s) => (
                <option key={s.id} value={s.id}>
                  {t("admin.spots.option", { spot: s.label, n: (placeCounts ? (placeCounts[s.id] ?? 0) : s.photos).toLocaleString(locale) })}
                </option>
              ))}
              <option value={NO_SPOT}>{t("admin.spots.option", { spot: t("admin.spots.noSpot"), n: (placeCounts ? (placeCounts[NO_SPOT] ?? 0) : unplaced).toLocaleString(locale) })}</option>
            </Select>
          )}
          {moments.length > 0 && (
            <Select aria-label={t("admin.moments.filter")} value={momentId} onChange={(e) => onMoment?.(e.target.value)} className="h-8 w-auto max-w-56 py-1 text-sm">
              <option value="">{t("admin.moments.allMoments")}</option>
              {[...moments, { id: NO_MOMENT, label: t("admin.moments.none") }].map((m) => (
                <option key={m.id} value={m.id}>
                  {momentCounts ? t("admin.spots.option", { spot: m.label, n: (momentCounts[m.id] ?? 0).toLocaleString(locale) }) : m.label}
                </option>
              ))}
            </Select>
          )}
        </div>
      )}
      <details className="group text-sm text-ink-muted">
        <summary className="inline-flex cursor-pointer items-center gap-1.5 rounded-md hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
          <Keyboard className="size-4" aria-hidden />
          {t("admin.moderation.shortcuts.title")}
        </summary>
        <ul className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
          {SHORTCUTS.map((key) => (
            <li key={key}>{t(`admin.moderation.shortcuts.${key}`)}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}
