"use client";

import { ImagePlus, Video } from "lucide-react";
import { useT } from "@/components/I18nProvider";
import { CaptureLink } from "./CaptureLink";
import { ShutterButton } from "./ShutterButton";
import type { CaptureProps } from "./types";
import { useFileInput } from "./useFileInput";

export function CameraAndPickerCapture({ onFiles, disabled, event }: CaptureProps) {
  const t = useT();
  const photo = useFileInput(onFiles, { camera: true, multiple: false, accept: "photos" });
  const video = useFileInput(onFiles, { camera: true, multiple: false, accept: "videos" });
  // The library has no camera to open, so it can take photos and videos at once.
  const picker = useFileInput(onFiles, { camera: false, multiple: true, accept: event.videos ? "media" : "photos" });
  return (
    <div className="flex flex-col items-center gap-3">
      {photo.input}
      {event.videos && video.input}
      {picker.input}
      <ShutterButton onClick={photo.open} disabled={disabled} label={t("guest.takePhoto")} />
      <span className="text-base font-semibold text-accent-ink">{t("guest.takePhoto")}</span>
      <div className="mt-2 flex flex-wrap justify-center">
        {event.videos && (
          <CaptureLink icon={Video} onClick={video.open} disabled={disabled}>
            {t("guest.takeVideo")}
          </CaptureLink>
        )}
        <CaptureLink icon={ImagePlus} onClick={picker.open} disabled={disabled}>
          {t(event.videos ? "guest.pickMedia" : "guest.pickPhotos")}
        </CaptureLink>
      </div>
    </div>
  );
}
