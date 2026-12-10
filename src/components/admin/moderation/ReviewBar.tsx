"use client";

import { ScanSearch } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { Button, SegmentedControl } from "@/components/ui";
import { api } from "@/lib/client/api";
import { pluralSuffix } from "@/lib/i18n/plural";
import { REVIEW_REASONS, type ReviewReason } from "@/lib/moderation/settings";
import type { ReasonCounts } from "./useAdminPhotos";

type Status = { waiting: number; unchecked: number; nudity: boolean };
const POLL_MS = 3_000;

/**
 * Above the photos "To review": the reasons to filter on (with their counts),
 * what the flags are, and the analysis of photos sent before the checks
 * (progress polled while it runs, the list fetched again when it's done).
 */
export function ReviewBar({ eventId, reason, onReason, counts, onAnalysed }: { eventId: string; reason: ReviewReason | ""; onReason: (reason: ReviewReason | "") => void; counts: ReasonCounts | null; onAnalysed: () => void }) {
  const t = useT();
  const locale = useLocale();
  const [status, setStatus] = useState<Status | null>(null);
  const [starting, setStarting] = useState(false);
  const running = useRef(false);

  // Once on arrival, then every few seconds while photos wait.
  const loaded = status !== null;
  const waiting = status?.waiting ?? 0;
  useEffect(() => {
    if (loaded && waiting === 0) return;
    if (waiting > 0) running.current = true;
    let alive = true;
    const timer = setTimeout(
      async () => {
        const next = await api<Status>(`/api/admin/events/${eventId}/review`).catch(() => null);
        if (!alive || !next) return;
        if (running.current && next.waiting === 0) {
          running.current = false;
          onAnalysed();
        }
        setStatus(next);
      },
      loaded ? POLL_MS : 0,
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [eventId, onAnalysed, loaded, waiting, status]);

  async function analyse() {
    setStarting(true);
    const next = await api<Status>(`/api/admin/events/${eventId}/review`, { method: "POST" }).catch(() => null);
    setStarting(false);
    if (next) {
      running.current = true;
      setStatus(next);
    }
  }

  // Reasons with a photo, the picked one, and nudity when the check is on: no empty "Too dark 0" on most events.
  const options = (["", ...REVIEW_REASONS] as const).filter((r) => r === "" || r === reason || (counts?.[r] ?? 0) > 0 || (r === "nudity" && status?.nudity));
  return (
    <div className="space-y-3">
      <p className="max-w-prose text-sm text-ink-muted">{t("admin.moderation.auto.hint")}</p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {options.length > 1 ? (
          <SegmentedControl
            composite
            role="tabs"
            name={t("admin.moderation.toReview")}
            value={reason}
            options={options}
            label={(r) => (r === "" ? t("admin.moderation.auto.allReasons") : `${t(`admin.moderation.auto.reasons.${r}`)} ${(counts?.[r] ?? 0).toLocaleString(locale)}`)}
            onChange={onReason}
            className="tabular-nums"
          />
        ) : (
          <span />
        )}
        {/* Always in the page, so the progress is announced. */}
        <p role="status" className="text-sm text-ink-muted tabular-nums empty:hidden">
          {status && status.waiting > 0 ? t(`admin.moderation.auto.analysing${pluralSuffix(locale, status.waiting)}`, { n: status.waiting.toLocaleString(locale) }) : ""}
        </p>
        {status && status.waiting === 0 && status.unchecked > 0 && (
          <Button size="sm" variant="secondary" onClick={analyse} loading={starting}>
            <ScanSearch className="size-4" aria-hidden />
            {t(`admin.moderation.auto.analyse${pluralSuffix(locale, status.unchecked)}`, { n: status.unchecked.toLocaleString(locale) })}
          </Button>
        )}
      </div>
    </div>
  );
}
