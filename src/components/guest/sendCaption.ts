"use client";

import type { PhotoDto } from "@/lib/photos";

export type CaptionResult = { ok: true; photo: PhotoDto } | { ok: false; error: string };

/** The guest's caption on one of their photos already sent; `null` removes it. Never throws. */
export async function sendCaption(slug: string, photoId: string, caption: string | null): Promise<CaptionResult> {
  const res = await fetch(`/api/e/${slug}/photos/${photoId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ caption }),
  }).catch(() => null);
  if (!res) return { ok: false, error: navigator.onLine ? "generic" : "offline" };
  const data = (await res.json().catch(() => ({}))) as { photo?: PhotoDto; error?: string };
  return res.ok && data.photo ? { ok: true, photo: data.photo } : { ok: false, error: data.error ?? "generic" };
}

/** What a caption change does to a photo already listed: these three, set or cleared together. */
export const captionFields = (photo: PhotoDto): Pick<PhotoDto, "caption" | "captionStatus" | "captionEditable"> => ({
  caption: photo.caption,
  captionStatus: photo.captionStatus,
  captionEditable: photo.captionEditable,
});
