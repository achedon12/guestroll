"use client";

import { LiveCameraCapture } from "@/components/capture/LiveCameraCapture";
import { captureComponents } from "@/components/capture/registry";
import { useT } from "@/components/I18nProvider";
import type { PublicEvent } from "@/lib/events";
import type { PhotoDto } from "@/lib/photos";
import { useMemo, useState } from "react";
import type { Filter } from "@/lib/effects";
import { FilterPicker } from "./FilterPicker";
import { ChallengePicker } from "./ChallengePicker";
import { ExposureCounter } from "./ExposureCounter";
import { CaptionDialog } from "@/components/guest/CaptionDialog";
import { trayCaption, UploadTray } from "./UploadTray";
import { useUploadQueue } from "./useUploadQueue";

interface CaptureHostProps {
  event: PublicEvent;
  /** The table the guest scanned: sent with each photo (`?at=`), checked by the server. */
  spotId: string | null;
  /** Challenges this guest already answered, from their own photos. */
  doneChallenges: ReadonlySet<string>;
  closedReason: "closed" | "full" | "quota" | null;
  remaining: number | null;
  sent: number;
  onUploaded: (photo: PhotoDto) => void;
  /** A photo already sent changed: its caption, written from the tray. */
  onPhotoChange: (photo: PhotoDto) => void;
  /** The page's own copy of a photo it lists: changed from the viewer too, gone once deleted. */
  listed: (id: string) => PhotoDto | undefined;
}

/**
 * The camera body: the event's color, the exposure counter, and whichever
 * capture component the event uses (see `capture/registry.ts`). Swapping the
 * capture component never touches the upload queue wired here.
 */
export function CaptureHost({ event, spotId, doneChallenges, closedReason, remaining, sent, onUploaded, onPhotoChange, listed }: CaptureHostProps) {
  const t = useT();
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const challenge = event.challenges.find((c) => c.id === challengeId);
  const [filter, setFilter] = useState<Filter>("none");
  const effects = useMemo(() => ({ event }), [event]);
  const queue = useUploadQueue(`/api/e/${event.slug}/photos${spotId ? `?at=${encodeURIComponent(spotId)}` : ""}`, onUploaded, effects);
  // The live camera stands in for the shutter of the camera modes; a library-only event has no camera to open.
  const Capture = event.liveCamera && event.captureMode !== "picker" ? LiveCameraCapture : captureComponents[event.captureMode];

  // Don't let a guest queue more files than their quota allows: the extra ones would only fail.
  const pending = queue.items.filter((i) => i.status !== "done" && i.status !== "error").length;
  const left = remaining === null ? null : Math.max(remaining - pending, 0);
  const disabled = closedReason !== null || left === 0;

  // The challenge is read when the files are queued, so switching it later doesn't retag photos still uploading.
  const onFiles = (files: File[]) => queue.add(left === null ? files : files.slice(0, left), challenge?.id ?? null, event.captureFilters ? filter : "none");

  // A sent photo's caption may change from the viewer below: the page's list is the one to read.
  const items = queue.items.map((item) => (item.photo ? { ...item, photo: listed(item.photo.id) } : item));
  // The print being captioned, by id: it keeps changing (progress) while the dialog is open.
  const [captioning, setCaptioning] = useState<string | null>(null);
  const captioned = items.find((i) => i.id === captioning);

  return (
    <div className="space-y-5">
      {/* First: the column's spacing goes to the boxes after it (a closed dialog has none), and its last child keeps none. */}
      {event.captions && (
        <CaptionDialog
          open={captioned !== undefined}
          preview={captioned?.preview ?? ""}
          initial={captioned ? trayCaption(captioned) : ""}
          reviewed={event.moderation === "pre"}
          onClose={() => setCaptioning(null)}
          onSave={async (caption) => {
            if (!captioned) return null;
            const saved = await queue.setCaption(captioned.id, caption);
            if (!saved.ok) return saved.error;
            if (saved.photo) onPhotoChange(saved.photo);
            return null;
          }}
        />
      )}
      {event.challenges.length > 0 && !closedReason && (
        <ChallengePicker challenges={event.challenges} value={challengeId} onChange={setChallengeId} done={doneChallenges} />
      )}
      <section className="relative rounded-camera bg-accent px-5 pt-5 pb-7 text-accent-ink shadow-[inset_0_-6px_0_rgb(0_0_0/0.08)]">
        <div className="flex items-start justify-between gap-3">
          {/* pb-5 offsets the shutter's -mt-4: a challenge on three lines or more pushes the shutter down instead of running into it. */}
          <p className="min-w-0 pt-1 pb-5 text-[15px] font-semibold text-pretty">{challenge ? t("guest.challengeActive", { label: challenge.label }) : null}</p>
          <ExposureCounter remaining={left} sent={sent} />
        </div>
        <div className="-mt-4">
          <Capture event={event} onFiles={onFiles} disabled={disabled} remaining={left} />
        </div>
        {closedReason && (
          <p className="mt-5 text-center text-[15px] font-medium text-pretty">{t(closedReason === "quota" ? "guest.quota" : closedReason === "full" ? "guest.full" : "guest.closed")}</p>
        )}
      </section>
      {event.captureFilters && !closedReason && <FilterPicker value={filter} onChange={setFilter} />}
      <UploadTray items={items} onRetry={queue.retry} onDismiss={queue.dismiss} onCaption={event.captions ? (item) => setCaptioning(item.id) : undefined} />
    </div>
  );
}
