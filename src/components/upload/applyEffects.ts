"use client";

import { readableInk } from "@/lib/color";
import { applyFilter, fitTextSize, frameDate, framePlan, type Filter, type Frame } from "@/lib/effects";
import type { PublicEvent } from "@/lib/events";

const MAX_DIMENSION = 3200;

let logoCache: { url: string; image: Promise<ImageBitmap | null> } | null = null;
function loadLogo(url: string): Promise<ImageBitmap | null> {
  if (logoCache?.url !== url) {
    logoCache = { url, image: fetch(url).then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? createImageBitmap(b) : null)).catch(() => null) };
  }
  return logoCache.image;
}

/**
 * Draws the filter and the frame into a JPEG. Returns the file untouched when
 * there's nothing to apply, or when the browser can't decode it (HEIC on
 * desktop Chrome…): a plain photo beats no photo.
 *
 * Guests' photos are sent with the filter only: the server draws the frame
 * (lib/images/frame.ts) from the same plan, and keeps the photo without it.
 * The frame drawn here is the photo booth's preview of what the server makes.
 */
export async function applyEffects(file: File, effects: { filter: Filter; frame: Frame; event: PublicEvent }): Promise<File> {
  const { filter, frame, event } = effects;
  if (filter === "none" && frame === "none") return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file;
  }

  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  // The page's language: the date reads as the guest reads dates.
  const plan = framePlan(frame, w, h, {
    name: event.name,
    date: frameDate(event.eventDate, document.documentElement.lang),
    accent: event.accentColor,
    ink: readableInk(event.accentColor),
    logo: Boolean(event.logoVersion),
  });
  const canvas = document.createElement("canvas");
  canvas.width = plan.width;
  canvas.height = plan.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return file;

  ctx.fillStyle = plan.background;
  ctx.fillRect(0, 0, plan.width, plan.height);
  ctx.drawImage(bitmap, plan.x, plan.y, w, h);
  bitmap.close();

  if (filter !== "none") {
    const pixels = ctx.getImageData(plan.x, plan.y, w, h);
    applyFilter(pixels.data, filter);
    ctx.putImageData(pixels, plan.x, plan.y);
  }

  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  ctx.fillStyle = plan.ink;
  ctx.textBaseline = "middle";
  for (const line of plan.texts) {
    const font = (px: number) => `${line.weight} ${px}px ${family}`;
    ctx.font = font(
      await fitTextSize(line.size, plan.maxTextWidth, (px) => {
        ctx.font = font(px);
        return ctx.measureText(line.text).width;
      }),
    );
    ctx.textAlign = line.align;
    ctx.globalAlpha = line.alpha;
    ctx.fillText(line.text, line.x, line.y);
    ctx.globalAlpha = 1;
  }

  if (plan.logo) {
    const logo = await loadLogo(`/api/e/${event.slug}/logo?v=${event.logoVersion}`);
    if (logo) ctx.drawImage(logo, plan.logo.x, plan.logo.y, plan.logo.size, plan.logo.size);
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
}
