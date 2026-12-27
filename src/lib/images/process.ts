import "server-only";
import sharp from "sharp";
import { fileTypeFromBuffer } from "file-type";
import { config } from "@/lib/config";
import { readExifDate } from "@/lib/exifDate";
import { analyze, type Analysis } from "./analysis";
import { drawFrame, type FrameLook } from "./frame";
import type { PhotoVariant } from "@/lib/policy";
import { PAGE_IMAGE_FORMATS, PAGE_IMAGE_WIDTHS, type PageImageFormat } from "@/lib/guestPage/formats";

const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/avif", "image/gif"]);

export class InvalidImageError extends Error {}

export interface ProcessedPhoto {
  /** With a frame, every variant is the framed photo (see `processPhoto`). */
  files: Record<PhotoVariant, Buffer>;
  /** The photo as it came, without the frame drawn on the variants (a JPEG); null without a frame. */
  unframed: Buffer | null;
  width: number;
  height: number;
  analysis: Analysis;
  /** The EXIF date of the file as received (see lib/exifDate.ts), before re-encoding drops it. */
  exifDate: string | null;
}

// The prebuilt sharp binaries can't decode HEVC-based HEIC (patent licensing),
// so iPhone photos that reach the server untouched go through a WASM decoder first.
// Its size is read from the header and checked before decoding: the decoder
// allocates width × height × 4 bytes up front, so a few hundred KB of identical
// tiles declaring 16k × 16k would take a gigabyte before sharp's limit applied.
async function decodeHeic(input: Buffer): Promise<ReturnType<typeof sharp>> {
  const { all } = await import("heic-decode");
  let images: Awaited<ReturnType<typeof all>>;
  try {
    images = await all({ buffer: input });
  } catch {
    throw new InvalidImageError("Unreadable image");
  }
  try {
    const first = images[0];
    if (!first?.width || !first.height || first.width * first.height > config.maxImagePixels) throw new InvalidImageError("Image too large");
    const { width, height, data } = await first.decode();
    return sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { raw: { width, height, channels: 4 } });
  } finally {
    images.dispose();
  }
}

/** Too many images already waiting: the caller asks the client to come back shortly. */
export class ImageQueueFullError extends Error {}

// Decoding and re-encoding take a few hundred MB for the largest photos: past a
// handful at once, a burst of uploads would exhaust the server's memory. The
// limit sits here, once the body is received, and not around receiving it: a
// slot held while a client trickles its upload in let six slow connections
// block every guest of the instance. Both numbers come from the environment
// (IMAGE_QUEUE_CONCURRENCY, IMAGE_QUEUE_WAITING).
let running = 0;
const waiting: (() => void)[] = [];

/** Uploads being processed or waiting for it: the background analysis makes way for them. */
export function imageQueueBusy(): boolean {
  return running > 0 || waiting.length > 0;
}

async function withSlot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= config.imageQueueConcurrency) {
    if (waiting.length >= config.imageQueueWaiting) throw new ImageQueueFullError("Too many images waiting");
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  running++;
  try {
    return await work();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

async function open(input: Buffer): Promise<ReturnType<typeof sharp>> {
  const type = await fileTypeFromBuffer(input);
  if (!type || !ACCEPTED.has(type.mime)) throw new InvalidImageError("Unsupported file type");
  if (type.mime === "image/heic" || type.mime === "image/heif") return decodeHeic(input);
  return sharp(input, { limitInputPixels: config.maxImagePixels, animated: false });
}

/**
 * Trusts the bytes, never the client's filename or Content-Type. Every variant
 * is re-encoded, which drops EXIF — GPS position and device serials included —
 * and neutralises anything smuggled after the image data.
 *
 * With `frame`, the variants show the photo in the event's frame (drawn here,
 * see ./frame.ts), and `unframed` keeps it without: the hosts' originals. The
 * analysis (blur, darkness, duplicates) reads the photo itself, not its frame.
 */
export function processPhoto(input: Buffer, frame: FrameLook | null = null): Promise<ProcessedPhoto> {
  return withSlot(async () => {
    let base: ReturnType<typeof sharp>;
    let exifDate: string | null = null;
    try {
      base = (await open(input)).rotate();
      const meta = await base.metadata();
      if (!meta.width || !meta.height) throw new Error("no dimensions");
      // A decoded HEIC has lost its EXIF: the file's own bytes still hold it.
      exifDate = readExifDate(meta.exif ?? input);
    } catch (err) {
      if (err instanceof InvalidImageError) throw err;
      throw new InvalidImageError("Unreadable image");
    }

    let unframed: Buffer | null = null;
    let shown = base;
    if (frame) {
      try {
        [unframed, shown] = await Promise.all([base.clone().jpeg({ quality: 92, mozjpeg: true }).toBuffer(), drawFrame(base, frame)]);
      } catch (error) {
        // A plain photo beats no photo: stored without the frame, as if there were none.
        console.error("[frame]", error);
        unframed = null;
        shown = base;
      }
    }
    const original = await shown.clone().jpeg({ quality: 92, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    const [display, thumb, analysis] = await Promise.all([
      shown.clone().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer(),
      shown.clone().resize({ width: 480, height: 480, fit: "cover", position: "attention" }).webp({ quality: 72 }).toBuffer(),
      analyze(base),
    ]);

    return {
      files: { original: original.data, display, thumb },
      unframed,
      width: original.info.width,
      height: original.info.height,
      analysis,
      exifDate,
    };
  });
}

/**
 * Event logos: any raster image, trimmed of empty borders and fitted into a
 * transparent 512 px square. SVG is refused on purpose: it can carry scripts
 * and external references, and the logo ends up inside downloadable files.
 */
export function processLogo(input: Buffer): Promise<Buffer> {
  return withSlot(async () => {
    try {
      return await (await open(input))
        .rotate()
        .trim()
        .resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer();
    } catch (err) {
      if (err instanceof InvalidImageError) throw err;
      throw new InvalidImageError("Unreadable image");
    }
  });
}

export interface ProcessedPageImage {
  files: { width: number; format: PageImageFormat; data: Buffer }[];
  width: number;
  height: number;
  /** 0–255: the dark and bright ends of the picture (see lib/guestPage/veil.ts). */
  tones: { dark: number; light: number };
}

/**
 * Pictures of the hosts' guest page (the background, the invitation card):
 * re-encoded in AVIF and WebP at the widths a page asks for, never wider than
 * the picture itself, without metadata. Transparency is kept: an invitation may
 * be a cut-out. `crisp` is for a card, whose small print must stay sharp.
 */
export function processPageImage(input: Buffer, { crisp = false } = {}): Promise<ProcessedPageImage> {
  return withSlot(async () => {
    let base: ReturnType<typeof sharp>;
    let width: number;
    let height: number;
    try {
      // Rotated into a buffer first: the dimensions read after are the upright ones.
      const upright = await (await open(input)).rotate().toBuffer({ resolveWithObject: true });
      ({ width, height } = upright.info);
      base = sharp(upright.data, { limitInputPixels: config.maxImagePixels });
    } catch (err) {
      if (err instanceof InvalidImageError) throw err;
      throw new InvalidImageError("Unreadable image");
    }
    const widths = PAGE_IMAGE_WIDTHS.filter((w, i) => i === 0 || w <= width);
    const files = await Promise.all(
      widths.flatMap((w) =>
        PAGE_IMAGE_FORMATS.map(async (format) => {
          const resized = base.clone().resize({ width: Math.min(w, width), withoutEnlargement: true });
          const data = await (format === "avif" ? resized.avif({ quality: crisp ? 62 : 52, effort: 4 }) : resized.webp({ quality: crisp ? 85 : 76 })).toBuffer();
          return { width: w, format, data };
        }),
      ),
    );
    return { files, width, height, tones: await imageTones(base) };
  });
}

/** The 2nd percentile of each pixel's darkest channel and the 98th of its brightest; transparent pixels don't count. */
async function imageTones(image: ReturnType<typeof sharp>): Promise<{ dark: number; light: number }> {
  const { data, info } = await image.clone().resize(64, 64, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const lows: number[] = [];
  const highs: number[] = [];
  for (let i = 0; i < data.length; i += info.channels) {
    if (data[i + 3] < 128) continue;
    lows.push(Math.min(data[i], data[i + 1], data[i + 2]));
    highs.push(Math.max(data[i], data[i + 1], data[i + 2]));
  }
  if (lows.length === 0) return { dark: 255, light: 0 };
  lows.sort((a, b) => a - b);
  highs.sort((a, b) => a - b);
  return { dark: lows[Math.floor((lows.length - 1) * 0.02)], light: highs[Math.ceil((highs.length - 1) * 0.98)] };
}
