"use client";

import { useCallback, useEffect, useRef, type ChangeEvent } from "react";

/** What an input takes: photos, videos, or both (for a library pick). */
export type FileKind = "photos" | "videos" | "media";

const ACCEPT: Record<FileKind, string> = { photos: "image/*", videos: "video/*", media: "image/*,video/*" };

export interface FileInputOptions {
  camera: boolean;
  multiple: boolean;
  /** Defaults to photos. */
  accept?: FileKind;
  /** Legacy: the same as `accept: "media"`. Don't combine it with `camera`. */
  video?: boolean;
}

/**
 * A hidden `<input type="file">` driven by any button. `capture="environment"`
 * makes mobile browsers open the rear camera directly instead of a file chooser.
 *
 * A camera input takes ONE kind, photos or videos. Chrome on Android only honours
 * `capture` when every accepted type is an image (or every one a video); with
 * `image/*,video/*` it ignores it and shows the photo picker, which has no camera.
 * For `video/*`, that holds from Chromium 132 (DisablePhotoPickerForVideoCapture):
 * older Chromium-based browsers may still show the picker there, unless the
 * browser already has the camera permission.
 */
export function useFileInput(onFiles: (files: File[]) => void, options: FileInputOptions) {
  const ref = useRef<HTMLInputElement>(null);
  const kind = options.accept ?? (options.video ? "media" : "photos");
  const mixedCamera = options.camera && kind === "media";

  useEffect(() => {
    if (mixedCamera && process.env.NODE_ENV !== "production") {
      console.warn('useFileInput: a camera input taking photos and videos opens the photo picker on Chrome for Android, not the camera. Use accept: "photos" or "videos".');
    }
  }, [mixedCamera]);

  const onChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? []);
      // Reset so picking the same file twice in a row still fires `change`.
      e.target.value = "";
      if (files.length) onFiles(files);
    },
    [onFiles],
  );

  const input = (
    <input
      ref={ref}
      type="file"
      accept={ACCEPT[kind]}
      className="sr-only"
      tabIndex={-1}
      aria-hidden
      multiple={options.multiple}
      {...(options.camera ? { capture: "environment" as const } : {})}
      onChange={onChange}
    />
  );

  return { input, open: () => ref.current?.click() };
}
