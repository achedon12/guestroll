"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  appPreferenceKey,
  arrivalDecision,
  cameraConstraints,
  cameraReducer,
  FIRST_FRAME_TIMEOUT_MS,
  failureReason,
  initialCameraState,
  SHOT_QUALITY,
  visibleCrop,
  wantsStream,
  type Facing,
} from "./liveCamera";

const stopAll = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop());

/** Resolves once the video shows a picture; rejects after `ms` without one, or at once when `signal` aborts. */
function firstFrame(video: HTMLVideoElement, ms: number, signal: AbortSignal): Promise<void> {
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener("loadeddata", done);
      signal.removeEventListener("abort", aborted);
    };
    const done = () => {
      cleanup();
      resolve();
    };
    const aborted = () => {
      cleanup();
      reject(Object.assign(new Error("No longer wanted"), { name: "AbortError" }));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(Object.assign(new Error("No picture from the camera"), { name: "TimeoutError" }));
    }, ms);
    video.addEventListener("loadeddata", done);
    signal.addEventListener("abort", aborted);
  });
}

/**
 * The live camera of the guest page: opens on arrival when it can, lets go of
 * the camera whenever the page is hidden or left, and says why it fell back
 * when it can't (see `liveCamera.ts` for the decisions themselves).
 *
 * Privacy: the stream only ever goes to the `<video>` element on the page. No
 * frame is read except the one drawn by `shoot`, when the guest presses the
 * shutter; that photo then takes the same road as any other (upload queue).
 */
export function useLiveCamera({ slug, enabled }: { slug: string; enabled: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [state, dispatch] = useReducer(cameraReducer, initialCameraState);
  const [facing, setFacing] = useState<Facing>("environment");
  const [mirrored, setMirrored] = useState(false);
  const [canSwitch, setCanSwitch] = useState(false);

  const release = useCallback(() => {
    if (streamRef.current) stopAll(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  // On arrival (and when uploads open again): open the camera, or fall back without asking.
  useEffect(() => {
    if (!enabled) return dispatch({ type: "stop" });
    let prefersApp = false;
    try {
      prefersApp = localStorage.getItem(appPreferenceKey(slug)) === "1";
    } catch {}
    const decision = arrivalDecision({ secure: window.isSecureContext, hasGetUserMedia: typeof navigator.mediaDevices?.getUserMedia === "function", prefersApp });
    if (decision === "start") dispatch({ type: "arrive", hidden: document.visibilityState === "hidden" });
    else if (decision === "chosen") dispatch({ type: "use-app" });
    else {
      // The reducer only takes errors from a camera being started: start, then fail at once.
      dispatch({ type: "start" });
      dispatch({ type: "error", reason: decision });
    }
  }, [enabled, slug]);

  const starting = state.status === "starting";
  useEffect(() => {
    if (!starting) return;
    let cancelled = false;
    const abort = new AbortController();
    void (async () => {
      // One camera at a time: switching sides closes the first before opening the other, which many phones need.
      release();
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia(cameraConstraints(facing));
      } catch (error) {
        if (!cancelled) dispatch({ type: "error", reason: failureReason(error) });
        return;
      }
      const video = videoRef.current;
      if (cancelled || !video) return stopAll(stream);
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      // Another app took the camera, or the system closed it: fall back rather than show a frozen picture.
      track?.addEventListener("ended", () => streamRef.current === stream && dispatch({ type: "error", reason: "busy" }));
      const side = track?.getSettings().facingMode;
      setMirrored(side ? side === "user" : facing === "user");
      video.srcObject = stream;
      // Muted and inline, it may play without a tap; if it doesn't, the first frame still shows and a tap plays it.
      video.play().catch(() => {});
      try {
        await firstFrame(video, FIRST_FRAME_TIMEOUT_MS, abort.signal);
      } catch (error) {
        if (cancelled) return;
        release();
        return dispatch({ type: "error", reason: failureReason(error) });
      }
      if (cancelled) return;
      dispatch({ type: "ready" });
    })();
    return () => {
      cancelled = true;
      // No timer or listener outlives a start that is no longer wanted.
      abort.abort();
    };
  }, [starting, facing, release]);

  // Once live: the device list is only complete once the camera is allowed. Its own effect, so
  // the start above moving on (starting → live) can't drop the answer.
  const live = state.status === "live";
  useEffect(() => {
    if (!live) return;
    let active = true;
    navigator.mediaDevices
      .enumerateDevices()
      .then((devices) => active && setCanSwitch(devices.filter((d) => d.kind === "videoinput").length > 1))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [live]);

  // Whenever the camera isn't wanted (hidden page, fallback, uploads closed), the light goes off.
  const wanted = wantsStream(state);
  useEffect(() => {
    if (!wanted) release();
  }, [wanted, release]);
  useEffect(() => release, [release]);

  // Hidden page: another tab, the phone locked, the camera app open. Back: the camera reopens, without a prompt.
  useEffect(() => {
    const onVisibility = () => dispatch({ type: document.visibilityState === "hidden" ? "hide" : "show" });
    const onPageHide = () => dispatch({ type: "hide" });
    const onPageShow = (e: PageTransitionEvent) => e.persisted && dispatch({ type: "show" });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  /**
   * Hands the camera over before a native camera input opens (a video, or the
   * shutter before the stream is ready): on iOS, both at once freeze one of them.
   * It comes back when the page has the focus again.
   */
  const suspend = useCallback(() => {
    dispatch({ type: "hide" });
    const back = () => {
      window.removeEventListener("focus", back);
      if (document.visibilityState === "visible") dispatch({ type: "show" });
    };
    // The file dialog takes the focus while it is open: the next focus is the guest coming back.
    setTimeout(() => window.addEventListener("focus", back), 0);
  }, []);

  const resume = useCallback(() => dispatch({ type: "show" }), []);

  /**
   * Makes sure the preview is moving before a shot. Where autoplay was blocked
   * (iOS Low Power Mode), the camera is "live" on a paused first frame: shooting
   * then would save that stale frame. Call it from the tap itself, so `play()`
   * runs inside the gesture; it waits for a fresh frame. False when the browser
   * still refuses to play: the caller hands over to the camera app.
   */
  const ensurePlaying = useCallback(async (): Promise<boolean> => {
    const video = videoRef.current;
    if (!video) return false;
    if (!video.paused) return true;
    try {
      await video.play();
    } catch {
      return false;
    }
    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined = undefined;
      const done = () => {
        clearTimeout(timer);
        video.removeEventListener("timeupdate", done);
        resolve();
      };
      timer = setTimeout(done, 1_000);
      if (typeof video.requestVideoFrameCallback === "function") video.requestVideoFrameCallback(() => done());
      else video.addEventListener("timeupdate", done);
    });
    return true;
  }, []);

  const switchSide = useCallback(() => {
    setFacing((f) => (f === "environment" ? "user" : "environment"));
    dispatch({ type: "start" });
  }, []);

  const retry = useCallback(() => {
    try {
      localStorage.removeItem(appPreferenceKey(slug));
    } catch {}
    dispatch({ type: "start" });
  }, [slug]);

  const chooseApp = useCallback(() => {
    try {
      localStorage.setItem(appPreferenceKey(slug), "1");
    } catch {}
    dispatch({ type: "use-app" });
  }, [slug]);

  /**
   * The picture on screen, as a JPEG file; null when there is none or the phone
   * ran out of memory. Cropped to the preview's 3:4 box (what the guest saw), and
   * never mirrored: only the selfie preview is, as in the phones' own camera
   * apps, so text in the photo reads the right way.
   */
  const shoot = useCallback(async (): Promise<File | null> => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !streamRef.current) return null;
    const canvas = document.createElement("canvas");
    try {
      // The stream's own size is already turned the way the phone is held.
      const crop = visibleCrop(video.videoWidth, video.videoHeight);
      canvas.width = crop.width;
      canvas.height = crop.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
      // No metadata at all: a canvas JPEG has no EXIF, so no location either.
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", SHOT_QUALITY));
      return blob ? new File([blob], `photo-${Date.now()}.jpg`, { type: "image/jpeg", lastModified: Date.now() }) : null;
    } catch {
      return null;
    } finally {
      // Gives the bitmap's memory back at once instead of at the next garbage collection.
      canvas.width = canvas.height = 0;
    }
  }, []);

  return { videoRef, state, facing, mirrored, canSwitch, shoot, ensurePlaying, switchSide, retry, chooseApp, suspend, resume };
}
