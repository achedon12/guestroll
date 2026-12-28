import "server-only";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { hasCjk } from "@/lib/cjk";
import { readableInk } from "@/lib/color";
import { config } from "@/lib/config";
import type { EventRow } from "@/lib/db/schema";
import { fitTextSize, frameDate, frameDraws, framePlan, type Frame, type FrameText } from "@/lib/effects";
import { parseLocale } from "@/lib/i18n/locale";
import { readLogo } from "@/lib/storage/files";

/**
 * Frames drawn by the server: the guest's phone sends the photo without its
 * frame, the server keeps it as it came and draws the frame on a copy, from
 * the same plan the browser draws from (lib/effects.ts `framePlan`), so a
 * framed photo looks the same as when phones drew it.
 */

/** What the frame of one event writes and shows. */
export interface FrameLook {
  frame: Frame;
  name: string;
  /** Already in the guest's language; empty without a date. */
  date: string;
  accent: string;
  /** The event's logo (a 512 px PNG), or null. */
  logo: Buffer | null;
}

// Bricolage Grotesque, the app's typeface, as a TTF for sharp's text renderer (see
// assets/fonts/README.md). The family list ends with a comma: Pango would read
// "SemiBold" as a weight otherwise, and fall back to another font.
const fontFile = (name: string) => path.join(/*turbopackIgnore: true*/ process.cwd(), "assets", "fonts", name);
const LATIN = { font: "Bricolage Grotesque SemiBold,", fontfile: fontFile("BricolageGrotesque-600.ttf") };
// Bricolage has no Chinese or Japanese: a line that needs them is set in Noto Sans TC, whole.
const CJK = { font: "Noto Sans TC Bold", fontfile: fontFile("NotoSansTC-Bold.otf") };

/**
 * The event's frame for a photo sent today, or null when it draws nothing (no
 * frame, a stamp without a logo). `lang`: the guest page's language, for the
 * date; the event's, then the instance's, when it's missing or unknown.
 */
export async function eventFrameLook(event: Pick<EventRow, "id" | "frame" | "name" | "eventDate" | "accentColor" | "logoVersion" | "defaultLocale">, lang: string | null): Promise<FrameLook | null> {
  if (!frameDraws(event.frame, Boolean(event.logoVersion))) return null;
  const logo = event.logoVersion ? await readLogo(event.id).catch(() => null) : null;
  if (!frameDraws(event.frame, Boolean(logo))) return null;
  const locale = parseLocale(lang) ?? event.defaultLocale ?? config.locale;
  return { frame: event.frame, name: event.name, date: frameDate(event.eventDate, locale), accent: event.accentColor, logo };
}

const escapeMarkup = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** One line rendered at `px`, cropped to its ink: a transparent PNG. */
function renderLine(line: FrameText, px: number, ink: string) {
  const alpha = line.alpha < 1 ? ` alpha="${Math.round(line.alpha * 100)}%"` : "";
  const { font, fontfile } = hasCjk(line.text) ? CJK : LATIN;
  return sharp({
    text: { text: `<span foreground="${ink}"${alpha}>${escapeMarkup(line.text)}</span>`, font: `${font} ${px}`, fontfile, dpi: 72, rgba: true },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
}

/** `image` at (`left`, `top`), cut to what lies inside a `width` × `height` canvas; null when nothing does. */
async function clipped(image: Buffer, size: { width: number; height: number }, left: number, top: number, canvas: { width: number; height: number }): Promise<OverlayOptions | null> {
  const x0 = Math.max(0, left);
  const y0 = Math.max(0, top);
  const x1 = Math.min(canvas.width, left + size.width);
  const y1 = Math.min(canvas.height, top + size.height);
  if (x1 <= x0 || y1 <= y0) return null;
  if (x0 === left && y0 === top && x1 - x0 === size.width && y1 - y0 === size.height) return { input: image, left, top };
  const input = await sharp(image).extract({ left: x0 - left, top: y0 - top, width: x1 - x0, height: y1 - y0 }).png().toBuffer();
  return { input, left: x0, top: y0 };
}

/**
 * The photo (upright, decoded by the caller) in its frame, as a new pipeline
 * to encode the variants from. The words are fitted as the browser fits them:
 * smaller step by step until they hold beside the logo.
 */
export async function drawFrame(photo: ReturnType<typeof sharp>, look: FrameLook): Promise<ReturnType<typeof sharp>> {
  const { data, info } = await photo.clone().toColourspace("srgb").raw().toBuffer({ resolveWithObject: true });
  const plan = framePlan(look.frame, info.width, info.height, { name: look.name, date: look.date, accent: look.accent, ink: readableInk(look.accent), logo: Boolean(look.logo) });
  const overlays: OverlayOptions[] = [{ input: data, raw: { width: info.width, height: info.height, channels: info.channels }, left: plan.x, top: plan.y }];

  for (const line of plan.texts) {
    if (!line.text.trim()) continue;
    const rendered = new Map<number, Awaited<ReturnType<typeof renderLine>>>();
    const at = async (px: number) => {
      if (!rendered.has(px)) rendered.set(px, await renderLine(line, px, plan.ink));
      return rendered.get(px)!;
    };
    const text = await at(await fitTextSize(line.size, plan.maxTextWidth, async (px) => (await at(px)).info.width));
    const left = Math.round(line.align === "center" ? line.x - text.info.width / 2 : line.x);
    const overlay = await clipped(text.data, text.info, left, Math.round(line.y - text.info.height / 2), plan);
    if (overlay) overlays.push(overlay);
  }

  if (plan.logo && look.logo) {
    const logo = await sharp(look.logo).resize(plan.logo.size, plan.logo.size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    const overlay = await clipped(logo, { width: plan.logo.size, height: plan.logo.size }, plan.logo.x, plan.logo.y, plan);
    if (overlay) overlays.push(overlay);
  }

  // Composited into raw pixels first: a resize on the same pipeline would run before the composite.
  const framed = await sharp({ create: { width: plan.width, height: plan.height, channels: 3, background: plan.background } })
    .composite(overlays)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return sharp(framed.data, { raw: { width: framed.info.width, height: framed.info.height, channels: framed.info.channels }, limitInputPixels: false });
}
