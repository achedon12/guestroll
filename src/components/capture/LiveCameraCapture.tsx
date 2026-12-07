"use client";

import { CameraOff, ImagePlus, RotateCcw, Smartphone, SwitchCamera, Video } from "lucide-react";
import { useEffect, useRef, useState, type FocusEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { cn } from "@/components/ui";
import { CaptureLink } from "./CaptureLink";
import { canRetry } from "./liveCamera";
import { captureComponents } from "./registry";
import { ShutterButton } from "./ShutterButton";
import type { CaptureProps } from "./types";
import { useFileInput } from "./useFileInput";
import { useLiveCamera } from "./useLiveCamera";

/**
 * The camera that opens on arrival (event setting "Open the camera on arrival"):
 * a live preview inside the page and a shutter that takes the frame on screen.
 * Browsers only open the phone's camera app from a tap, so this is the only way
 * for the camera to be there the moment the guest lands.
 *
 * Whenever the browser can't (refused, http, in-app browser, no camera…), or the
 * guest prefers it, the event's usual capture component takes over: the shutter
 * then opens the camera app, as on any other event.
 */
export function LiveCameraCapture(props: CaptureProps) {
  const { onFiles, disabled, event } = props;
  const t = useT();
  const { videoRef, state, facing, mirrored, canSwitch, shoot, ensurePlaying, switchSide, retry, chooseApp, suspend, resume } = useLiveCamera({ slug: event.slug, enabled: !disabled });
  const [flash, setFlash] = useState(0);
  // Read out after each shot; shown too when the shot failed.
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const [shooting, setShooting] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // The native inputs stay one tap away: videos, the library, and the shutter while the camera isn't live.
  const fromNativeCamera = (files: File[]) => {
    resume();
    onFiles(files);
  };
  const photo = useFileInput(fromNativeCamera, { camera: true, multiple: false, accept: "photos" });
  const video = useFileInput(fromNativeCamera, { camera: true, multiple: false, accept: "videos" });
  const picker = useFileInput(onFiles, { camera: false, multiple: true, accept: event.videos ? "media" : "photos" });
  const withPicker = event.captureMode === "both";

  // The button the guest pressed may be gone once the view changes: keep the focus in the camera, not lost on <body>.
  // Only when the focus was in the camera: arriving on the page (even straight into a fallback) leaves
  // it where the browser put it. A removed button fires no blur, so `focusInside` stays true for it.
  const fallback = state.status === "fallback";
  const focusInside = useRef(false);
  const trackFocus = {
    onFocus: () => (focusInside.current = true),
    onBlur: (e: FocusEvent<HTMLDivElement>) => (focusInside.current = e.currentTarget.contains(e.relatedTarget as Node | null)),
  };
  useEffect(() => {
    if (!focusInside.current) return;
    if (document.activeElement === document.body || document.activeElement === null) root.current?.focus({ preventScroll: true });
  }, [fallback]);

  if (disabled || state.status === "fallback") {
    const Native = captureComponents[event.captureMode];
    const reason = state.status === "fallback" ? state.reason : null;
    return (
      <div ref={root} tabIndex={-1} {...trackFocus} className="space-y-4 outline-none" data-camera={reason ? `fallback-${reason}` : "off"}>
        {/* mt-5 undoes the host's -mt-4: at full width, the notice would run under the exposure counter. */}
        {reason && reason !== "chosen" && (
          <p role="status" className="mt-5 flex items-start gap-2 rounded-xl bg-accent-ink/10 px-3 py-2.5 text-sm font-medium text-pretty text-accent-ink">
            <CameraOff className="mt-0.5 size-4 shrink-0" aria-hidden />
            {t(`guest.live.fallback.${reason}`)}
          </p>
        )}
        <Native {...props} />
        {reason && (canRetry(reason) || reason === "chosen") && (
          <div className="flex justify-center">
            <CaptureLink icon={reason === "chosen" ? Smartphone : RotateCcw} onClick={retry} disabled={disabled}>
              {t(reason === "chosen" ? "guest.live.useLive" : "guest.live.retry")}
            </CaptureLink>
          </div>
        )}
      </div>
    );
  }

  const live = state.status === "live";

  async function onShutter() {
    if (!live) {
      // Not live yet (permission prompt, page coming back): the camera app does the job, nobody waits.
      suspend();
      return photo.open();
    }
    if (shooting) return;
    setShooting(true);
    // First, in the tap itself: a preview stuck on its first frame (autoplay blocked) is played,
    // so the photo is the room now, not then. If it still won't play, the camera app takes it.
    if (!(await ensurePlaying())) {
      setShooting(false);
      suspend();
      return photo.open();
    }
    setFlash((n) => n + 1);
    const file = await shoot();
    setShooting(false);
    if (!file) return setMessage({ text: t("guest.live.shotFailed"), failed: true });
    setMessage({ text: t("guest.live.taken"), failed: false });
    onFiles([file]);
  }

  function openNative(open: () => void) {
    suspend();
    open();
  }

  return (
    <div ref={root} tabIndex={-1} {...trackFocus} className="flex flex-col items-center gap-3 outline-none" data-camera={state.status}>
      {photo.input}
      {event.videos && video.input}
      {withPicker && picker.input}

      {/* A fixed box from the first paint: the picture arriving moves nothing. Never taller than half the screen, so the shutter stays in view. */}
      <div className="relative mt-5 aspect-[3/4] w-full max-w-[calc(52dvh*3/4)] overflow-hidden rounded-2xl bg-black shadow-[0_0_0_1px_rgb(0_0_0/0.15)]">
        <video
          ref={videoRef}
          playsInline
          muted
          aria-label={t("guest.live.preview")}
          // Some browsers start the stream paused: a tap on the picture plays it. The selfie preview is
          // mirrored like a mirror; the photo itself is not (see `shoot`).
          onClick={(e) => void e.currentTarget.play().catch(() => {})}
          className={cn("size-full object-cover transition-opacity duration-300", mirrored && "-scale-x-100", live ? "opacity-100" : "opacity-0")}
        />
        {state.status === "paused" ? (
          <button type="button" onClick={resume} className="absolute inset-0 grid place-items-center p-6 text-center text-[15px] font-medium text-white/85">
            {t("guest.live.paused")}
          </button>
        ) : (
          !live && (
            // Lets taps through to the video: where autoplay is blocked (iOS Low Power Mode), a tap plays it.
            <p role="status" className="pointer-events-none absolute inset-0 grid place-items-center p-6 text-center text-[15px] font-medium text-white/85">
              {t("guest.live.starting")}
            </p>
          )
        )}
        {flash > 0 && <span key={flash} aria-hidden className="pointer-events-none absolute inset-0 bg-white opacity-0 animate-[camera-flash_260ms_ease-out]" />}
        {live && canSwitch && (
          <button
            type="button"
            onClick={switchSide}
            aria-label={t(facing === "environment" ? "guest.live.switchToFront" : "guest.live.switchToBack")}
            className="absolute top-2 right-2 grid size-11 place-items-center rounded-full bg-black/45 text-white backdrop-blur-sm hover:bg-black/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <SwitchCamera className="size-5" aria-hidden />
          </button>
        )}
      </div>

      <ShutterButton onClick={() => void onShutter()} disabled={disabled || shooting} label={t("guest.takePhoto")} />
      <span className="text-base font-semibold text-accent-ink">{t("guest.takePhoto")}</span>
      <p aria-live="polite" className={message?.failed ? "text-center text-sm font-medium text-accent-ink" : "sr-only"}>
        {message?.text}
      </p>

      <div className="mt-1 flex flex-wrap justify-center">
        {event.videos && (
          <CaptureLink icon={Video} onClick={() => openNative(video.open)} disabled={disabled}>
            {t("guest.takeVideo")}
          </CaptureLink>
        )}
        {withPicker && (
          <CaptureLink icon={ImagePlus} onClick={picker.open} disabled={disabled}>
            {t(event.videos ? "guest.pickMedia" : "guest.pickPhotos")}
          </CaptureLink>
        )}
        <CaptureLink icon={Smartphone} onClick={chooseApp} disabled={disabled}>
          {t("guest.live.useApp")}
        </CaptureLink>
      </div>
    </div>
  );
}
