"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Filter } from "@/lib/effects";
import type { PublicEvent } from "@/lib/events";
import type { PhotoDto } from "@/lib/photos";
import { CAPTION_HEADER, encodeCaptionHeader } from "@/lib/caption";
import { newUploadKey, UPLOAD_KEY_HEADER } from "@/lib/uploadKey";
import { sendCaption, type CaptionResult } from "@/components/guest/sendCaption";
import { applyEffects } from "./applyEffects";
import { claimResume, listPending, removePending, savePending, scopeOf, updatePending } from "./pendingStore";
import { heldRetryDue, isHeld } from "./uploadFailure";
import { isVideoFile, videoPoster } from "./videoPoster";

export type UploadStatus = "queued" | "compressing" | "uploading" | "done" | "error";

export interface UploadItem {
  /**
   * Made when the file is taken, saved with it, and sent as its `Idempotency-Key`
   * with every attempt: a resend after a lost answer gets the stored photo back.
   */
  id: string;
  file: File;
  /** Where it goes: an item resumed from an earlier visit keeps the table it was taken at. */
  endpoint: string;
  /** Left unsent by an earlier visit and picked up again. */
  resumed?: boolean;
  /** Challenge picked when the photo was taken; sent with it. */
  challengeId: string | null;
  /** Applied in the browser before compression (see applyEffects); the frame is the server's. Photos only. */
  filter: Filter;
  /** Empty for a video until its poster is drawn. */
  preview: string;
  video: boolean;
  status: UploadStatus;
  progress: number;
  /** API error code (`too_large`, `quota_reached`…), translated by the UI. */
  error?: string;
  /**
   * What the guest wrote for it (normalized; null: they cleared it). Undefined
   * until they write one. Sent with the file, or after it (see `setCaption`).
   */
  caption?: string | null;
  /** Once sent: the photo as the server has it. Its caption is then changed on the server. */
  photo?: PhotoDto;
  /** The caption written while it was sending couldn't be saved after it. */
  captionError?: string;
}

// Big enough to keep detail for prints, small enough to upload over a crowded
// venue's 4G in a few seconds.
const MAX_DIMENSION = 3200;
const MAX_ATTEMPTS = 3;
// Errors that will fail identically on retry: don't hammer the server. The ones
// the hosts can lift (closed, limit reached) aren't retried either, but keep the
// saved copy: see uploadFailure.
export const PERMANENT = new Set(["too_large", "invalid_image", "invalid_video", "video_too_long", "videos_off", "forbidden", "not_found"]);
// Refused until the guest gives the name the hosts require: retrying won't help,
// but the photo stays saved and goes once they have (the page asks on the next visit).
const NEEDS_NAME = "name_required";
// The server allows the same second of slack (see the photos route).
const DURATION_SLACK_MS = 1_000;

class Refused extends Error {}

async function compress(file: File): Promise<File> {
  try {
    const { default: imageCompression } = await import("browser-image-compression");
    return await imageCompression(file, {
      maxWidthOrHeight: MAX_DIMENSION,
      maxSizeMB: 6,
      initialQuality: 0.88,
      // Its worker loads the library from a CDN: blocked by the page's CSP, and a
      // request to a third party from every guest. Compression runs in the page.
      useWebWorker: false,
      fileType: "image/jpeg",
      preserveExif: false,
    });
  } catch {
    // Browsers that can't decode the file (HEIC on desktop Chrome…) send the
    // original; the server knows how to convert it.
    return file;
  }
}

/** A photo goes as a form; a video as its poster then itself (see lib/video/receive.ts). */
type Payload = { photo: File; taken: string | null } | { video: File; poster: Blob };

/**
 * The date the photo was taken, read from the file before compression drops
 * its EXIF (GPS and all): that date alone is sent, so the hosts' programme
 * sorts a photo picked from the gallery by when it was shot, not sent.
 */
async function takenDate(file: File): Promise<string | null> {
  try {
    const { EXIF_SCAN_BYTES, readExifDate } = await import("@/lib/exifDate");
    return readExifDate(new Uint8Array(await file.slice(0, EXIF_SCAN_BYTES).arrayBuffer()));
  } catch {
    return null;
  }
}

function send(url: string, key: string, payload: Payload, challengeId: string | null, caption: string | null, onProgress: (ratio: number) => void): Promise<PhotoDto> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let body: FormData | Blob;
    if ("photo" in payload) {
      body = new FormData();
      body.append("photo", payload.photo, payload.photo.name || "photo.jpg");
      if (challengeId) body.append("challenge", challengeId);
      if (caption) body.append("caption", caption);
      if (payload.taken) body.append("taken", payload.taken);
      // The frame is the server's to draw, so it keeps the photo without it; the date it writes reads in the page's language.
      body.append("unframed", "1");
      if (document.documentElement.lang) body.append("lang", document.documentElement.lang);
      xhr.open("POST", url);
    } else {
      body = new Blob([payload.poster, payload.video]);
      const target = new URL(url, location.origin);
      if (challengeId) target.searchParams.set("challenge", challengeId);
      xhr.open("POST", target.pathname + target.search);
      xhr.setRequestHeader("Content-Type", "application/vnd.guestroll.video");
      xhr.setRequestHeader("X-Poster-Bytes", String(payload.poster.size));
      // A header, not the query string: the words stay out of logs.
      if (caption) xhr.setRequestHeader(CAPTION_HEADER, encodeCaptionHeader(caption));
    }
    xhr.setRequestHeader(UPLOAD_KEY_HEADER, key);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let json: { photo?: PhotoDto; error?: string } = {};
      try {
        json = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && json.photo) resolve(json.photo);
      else reject(new Error(json.error ?? "generic"));
    };
    xhr.onerror = () => reject(new Error(navigator.onLine ? "generic" : "offline"));
    xhr.send(body);
  });
}

// Page-wide, not per hook: a queue unmounted mid-upload keeps sending, and a
// remount resuming its files from the store would send them a second time.
const queuedIds = new Set<string>();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function waitOnline(): Promise<void> {
  if (navigator.onLine) return Promise.resolve();
  return new Promise((resolve) => window.addEventListener("online", () => resolve(), { once: true }));
}

/**
 * Sequential upload queue. One file at a time matches the server's one-upload-
 * per-guest lock, keeps the phone responsive, and gives honest progress.
 *
 * A caption written while a file waits is saved with it (IndexedDB) and sent
 * with it, under the same `Idempotency-Key`. A resend never changes the photo
 * the server already stored, its caption included: when the photo the server
 * answers with doesn't carry what the guest last wrote (written during the
 * send, or the first attempt went through before they wrote it), the queue
 * sends the caption on its own afterwards, as an edit.
 */
export function useUploadQueue(endpoint: string, onUploaded: (photo: PhotoDto) => void, effects?: { event: PublicEvent }) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const queue = useRef<UploadItem[]>([]);
  const running = useRef(false);
  const onUploadedRef = useRef(onUploaded);
  const effectsRef = useRef(effects);
  // What the guest last wrote per item, read when its request is built and after it.
  const captions = useRef(new Map<string, string | null>());
  // Each item's first save to the store: a caption written right away waits for it.
  const saving = useRef(new Map<string, Promise<void>>());
  const sent = useRef(new Map<string, PhotoDto>());
  // Refused for now (see uploadFailure), and when the last one was.
  const held = useRef(new Map<string, UploadItem>());
  const heldAt = useRef(0);
  useEffect(() => {
    onUploadedRef.current = onUploaded;
    effectsRef.current = effects;
  }, [onUploaded, effects]);

  const patch = useCallback((id: string, change: Partial<UploadItem>) => {
    setItems((list) => list.map((item) => (item.id === id ? { ...item, ...change } : item)));
  }, []);

  const preparePhoto = useCallback(async (item: UploadItem) => {
    const fx = effectsRef.current;
    // The filter only: the server draws the event's frame (see `send`).
    const withEffects = fx ? await applyEffects(item.file, { filter: item.filter, frame: "none", event: fx.event }).catch(() => item.file) : item.file;
    return compress(withEffects);
  }, []);

  const prepareVideo = useCallback(
    async (item: UploadItem): Promise<Payload> => {
      const limits = effectsRef.current?.event.videos;
      if (!limits) throw new Refused("videos_off");
      if (item.file.size > limits.maxBytes) throw new Refused("too_large");
      const { poster, durationMs } = await videoPoster(item.file);
      if (durationMs !== null && durationMs > limits.maxSeconds * 1000 + DURATION_SLACK_MS) throw new Refused("video_too_long");
      if (!item.preview) patch(item.id, { preview: URL.createObjectURL(poster) });
      return { video: item.file, poster };
    },
    [patch],
  );

  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    while (queue.current.length) {
      const item = queue.current.shift()!;
      patch(item.id, { status: "compressing", error: undefined });
      let payload: Payload;
      try {
        payload = item.video ? await prepareVideo(item) : { photo: await preparePhoto(item), taken: await takenDate(item.file) };
      } catch (error) {
        // Checked on the phone, before sending 100 MB the server would refuse.
        const code = error instanceof Refused ? error.message : "generic";
        void removePending(item.id);
        patch(item.id, { status: "error", error: code });
        continue;
      }

      for (let attempt = 1; ; attempt++) {
        await waitOnline();
        patch(item.id, { status: "uploading", progress: 0 });
        try {
          let photo = await send(item.endpoint, item.id, payload, item.challengeId, captions.current.get(item.id) ?? null, (progress) => patch(item.id, { progress }));
          void removePending(item.id);
          let captionError: string | undefined;
          // The words written while the file was on its way (or lost to a resend), sent
          // one request at a time: an edit made while one is out is picked up after it,
          // the last one wins. Until `sent` is set below, `setCaption` only records them.
          let tried: string | null | undefined;
          for (;;) {
            const wanted = captions.current.get(item.id);
            if (wanted === undefined || wanted === (photo.caption ?? null) || wanted === tried || !photo.captionEditable || !item.endpoint) break;
            tried = wanted;
            const saved = await sendCaption(slugOf(item.endpoint), photo.id, wanted);
            if (!saved.ok) {
              captionError = saved.error;
              break;
            }
            photo = saved.photo;
          }
          sent.current.set(item.id, photo);
          patch(item.id, { status: "done", progress: 1, photo, captionError });
          onUploadedRef.current(photo);
          break;
        } catch (error) {
          const code = (error as Error).message;
          if (code === "rate_limited") {
            // The server is busy, not failing: wait our turn without using up an attempt.
            // The jitter keeps a room of phones from all coming back at the same second.
            attempt--;
            await wait(4_000 + Math.random() * 4_000);
            continue;
          }
          if (PERMANENT.has(code) || isHeld(code) || code === NEEDS_NAME || attempt >= MAX_ATTEMPTS) {
            // A network that gave up stays saved for the next visit, and so does a refusal
            // the hosts can lift or a missing name; any other refusal never changes.
            if (PERMANENT.has(code)) void removePending(item.id);
            if (isHeld(code)) {
              held.current.set(item.id, item);
              heldAt.current = Date.now();
            }
            patch(item.id, { status: "error", error: code });
            break;
          }
          await wait(1_500 * attempt);
        }
      }
    }
    running.current = false;
  }, [patch, preparePhoto, prepareVideo]);

  const enqueue = useCallback(
    (added: UploadItem[]) => {
      for (const item of added) {
        queuedIds.add(item.id);
        if (item.caption !== undefined) captions.current.set(item.id, item.caption);
      }
      queue.current.push(...added);
      setItems((list) => [...added, ...list]);
      void run();
    },
    [run],
  );

  const add = useCallback(
    (files: File[], challengeId: string | null = null, filter: Filter = "none") => {
      const added = files.map<UploadItem>((file) => ({
        id: newUploadKey(),
        file,
        endpoint,
        challengeId,
        filter,
        // A video's own URL won't show in an <img>: its poster replaces it once drawn.
        preview: isVideoFile(file) ? "" : URL.createObjectURL(file),
        video: isVideoFile(file),
        status: "queued",
        progress: 0,
      }));
      // Saved before anything is sent: closing the page from here on loses nothing.
      for (const item of added) {
        saving.current.set(item.id, savePending({ id: item.id, endpoint, scope: scopeOf(endpoint), file: item.file, name: item.file.name, challengeId, filter, createdAt: Date.now() }));
      }
      enqueue(added);
    },
    [endpoint, enqueue],
  );

  // Once per page: what an earlier visit to this event left unsent goes first.
  const scope = scopeOf(endpoint);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!(await claimResume(scope)) || cancelled) return;
      // Photos taken while the list was read are already queued: they are saved too.
      const pending = (await listPending(scope)).filter((p) => !queuedIds.has(p.id));
      if (cancelled || pending.length === 0) return;
      enqueue(
        pending.map<UploadItem>((p) => {
          const file = new File([p.file], p.name || "photo.jpg", { type: p.file.type });
          const video = isVideoFile(file);
          return { id: p.id, file, endpoint: p.endpoint, resumed: true, challengeId: p.challengeId, filter: p.filter, caption: p.caption, preview: video ? "" : URL.createObjectURL(file), video, status: "queued", progress: 0 };
        }),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [scope, enqueue]);

  // Coming back to the page tries the held files again, once a minute at most:
  // the hosts may have reopened uploads in the meantime.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || held.current.size === 0 || !heldRetryDue(heldAt.current, Date.now())) return;
      const again = [...held.current.values()];
      held.current.clear();
      for (const item of again) patch(item.id, { status: "queued", error: undefined, progress: 0 });
      queue.current.push(...again);
      void run();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [patch, run]);

  const retry = useCallback(
    (id: string) => {
      const item = items.find((i) => i.id === id);
      if (!item) return;
      held.current.delete(id);
      patch(id, { status: "queued", error: undefined, progress: 0 });
      queue.current.push(item);
      void run();
    },
    [items, patch, run],
  );

  const dismiss = useCallback((id: string) => {
    // Dismissing a failed photo is the guest giving up on it.
    void removePending(id);
    held.current.delete(id);
    setItems((list) => {
      const item = list.find((i) => i.id === id);
      if (item?.preview) URL.revokeObjectURL(item.preview);
      return list.filter((i) => i.id !== id);
    });
  }, []);

  /**
   * The guest's caption for one item (normalized by the caller; null clears
   * it). Before the file is sent, saved with it; once sent, changed on the
   * server, and the photo it answers with is returned for the page's lists.
   */
  const setCaption = useCallback(
    async (id: string, caption: string | null): Promise<CaptionResult | { ok: true; photo?: undefined }> => {
      const photo = sent.current.get(id);
      if (photo) {
        const saved = await sendCaption(slugOf(endpoint), photo.id, caption);
        if (saved.ok) {
          sent.current.set(id, saved.photo);
          patch(id, { photo: saved.photo, caption: saved.photo.caption ?? null, captionError: undefined });
        }
        return saved;
      }
      captions.current.set(id, caption);
      patch(id, { caption });
      await saving.current.get(id);
      await updatePending(id, { caption });
      return { ok: true };
    },
    [endpoint, patch],
  );

  return { items, add, retry, dismiss, setCaption };
}

/** `/api/e/<slug>/photos?at=…` → `<slug>`. */
const slugOf = (endpoint: string) => scopeOf(endpoint).split("/")[3];
