"use client";

import { Video } from "lucide-react";
import { useT } from "@/components/I18nProvider";
import { CaptureLink } from "./CaptureLink";
import { ShutterButton } from "./ShutterButton";
import type { CaptureProps } from "./types";
import { useFileInput } from "./useFileInput";

/**
 * Default: one shutter button that opens the phone's camera. When the event takes
 * videos, a second button films one: a single camera input can't offer both on
 * Chrome for Android (see `useFileInput`).
 */
export function CameraCapture({ onFiles, disabled, event }: CaptureProps) {
  const t = useT();
  const photo = useFileInput(onFiles, { camera: true, multiple: false, accept: "photos" });
  const video = useFileInput(onFiles, { camera: true, multiple: false, accept: "videos" });
  return (
    <div className="flex flex-col items-center gap-3">
      {photo.input}
      {event.videos && video.input}
      <ShutterButton onClick={photo.open} disabled={disabled} label={t("guest.takePhoto")} />
      <span className="text-base font-semibold text-accent-ink">{t("guest.takePhoto")}</span>
      {event.videos && (
        <div className="mt-2">
          <CaptureLink icon={Video} onClick={video.open} disabled={disabled}>
            {t("guest.takeVideo")}
          </CaptureLink>
        </div>
      )}
    </div>
  );
}
