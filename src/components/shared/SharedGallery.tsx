"use client";

import { Download } from "lucide-react";
import { useRef, useState } from "react";
import { Lightbox } from "@/components/guest/Lightbox";
import { PhotoGrid } from "@/components/guest/PhotoGrid";
import { useT } from "@/components/I18nProvider";
import { Button, buttonClass, Chip, ChipLabel, ChipRow, EmptyState } from "@/components/ui";
import type { Challenge } from "@/lib/challenges";
import type { PhotoDto } from "@/lib/photos";
import { MomentChips } from "./MomentChips";

interface SharedGalleryProps {
  token: string;
  initialPhotos: PhotoDto[];
  initialCursor: number | null;
  total: number;
  allowDownload: boolean;
  challenges: Challenge[];
  /** The programme's moments, earliest first; none: no moment filter. */
  moments?: { id: string; label: string }[];
}

/** The album behind a gallery link: everyone's visible photos, as prints. */
export function SharedGallery({ token, initialPhotos, initialCursor, total, allowDownload, challenges, moments = [] }: SharedGalleryProps) {
  const t = useT();
  const [photos, setPhotos] = useState(initialPhotos);
  const [cursor, setCursor] = useState(initialCursor);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [challengeId, setChallengeId] = useState("");
  const [momentId, setMomentId] = useState("");

  // The request in flight. Arrow keys pick a chip per press: each pick cancels
  // the one before, so a late answer never shows another challenge's photos.
  const request = useRef<AbortController | null>(null);

  async function fetchPage(challenge: string, moment: string, before?: number) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const query = new URLSearchParams();
    if (challenge) query.set("challenge", challenge);
    if (moment) query.set("moment", moment);
    if (before) query.set("before", String(before));
    const res = await fetch(`/api/g/${token}/photos?${query}`, { signal: controller.signal }).catch(() => null);
    const data = res?.ok ? ((await res.json().catch(() => null)) as { photos: PhotoDto[]; nextCursor: number | null } | null) : null;
    // Superseded: the newer request owns the grid and the loading state.
    if (controller.signal.aborted) return "stale" as const;
    request.current = null;
    return data;
  }

  async function loadMore() {
    if (cursor === null) return;
    setLoading(true);
    const data = await fetchPage(challengeId, momentId, cursor);
    if (data === "stale") return;
    if (data) {
      setPhotos((list) => [...list, ...data.photos.filter((p) => !list.some((q) => q.id === p.id))]);
      setCursor(data.nextCursor);
    }
    setLoading(false);
  }

  async function pick(id: string, moment = momentId) {
    setChallengeId(id);
    setMomentId(moment);
    setLoading(true);
    const data = await fetchPage(id, moment);
    if (data === "stale") return;
    if (data) {
      setPhotos(data.photos);
      setCursor(data.nextCursor);
    }
    setLoading(false);
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-muted tabular-nums">{t("shared.photos", { n: total })}</p>
        {allowDownload && total > 0 && (
          <a href={`/api/g/${token}/archive`} className={buttonClass("secondary", "sm")}>
            <Download className="size-4" aria-hidden />
            {t("shared.downloadAll")}
          </a>
        )}
      </div>
      {challenges.length > 0 && (
        <ChipRow aria-label={t("shared.byChallenge")}>
          {[{ id: "", label: t("shared.allPhotos") }, ...challenges].map((c) => (
            <Chip key={c.id || "all"} active={challengeId === c.id} onClick={() => pick(c.id)}>
              <ChipLabel>{c.label}</ChipLabel>
            </Chip>
          ))}
        </ChipRow>
      )}
      <MomentChips moments={moments} value={momentId} onChange={(id) => pick(challengeId, id)} />
      {photos.length === 0 ? <EmptyState>{t("shared.empty")}</EmptyState> : <PhotoGrid photos={photos} onOpen={setOpen} className="sm:grid-cols-4 lg:grid-cols-5" />}
      {cursor !== null && (
        <div className="flex justify-center">
          <Button variant="secondary" onClick={loadMore} loading={loading}>
            {t("common.loadMore")}
          </Button>
        </div>
      )}
      {open !== null && <Lightbox photos={photos} index={open} onIndex={setOpen} canDownload={() => allowDownload} />}
    </section>
  );
}
