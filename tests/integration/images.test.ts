import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { config } from "@/lib/config";
import { frameLayout } from "@/lib/effects";
import type { FrameLook } from "@/lib/images/frame";
import { ImageQueueFullError, InvalidImageError, processLogo, processPhoto } from "@/lib/images/process";
import { freshEnv } from "../helpers/env";
import { jpeg, png } from "../helpers/images";

describe("the image queue's settings", () => {
  let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
  afterEach(() => {
    env?.cleanup();
    env = undefined;
  });

  async function configWith(vars: Record<string, string> = {}) {
    env = await freshEnv(vars);
    return (await import("@/lib/config")).config;
  }

  it("keeps 3 at once and 12 waiting when the environment says nothing", async () => {
    const limits = await configWith();
    expect([limits.imageQueueConcurrency, limits.imageQueueWaiting]).toEqual([3, 12]);
  });

  it("reads custom values up to their ceilings", async () => {
    const limits = await configWith({ IMAGE_QUEUE_CONCURRENCY: "8", IMAGE_QUEUE_WAITING: "100" });
    expect([limits.imageQueueConcurrency, limits.imageQueueWaiting]).toEqual([8, 100]);
  });

  it("lets a burst of 16 through with IMAGE_QUEUE_WAITING=13", async () => {
    await configWith({ IMAGE_QUEUE_WAITING: "13" });
    const { processPhoto: process } = await import("@/lib/images/process");
    const inputs = await Promise.all(Array.from({ length: 16 }, () => png(200, 150)));
    const results = await Promise.allSettled(inputs.map((i) => process(i)));
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
  });

  it("has no waiting room with IMAGE_QUEUE_WAITING=0: past the running ones, uploads get refused", async () => {
    await configWith({ IMAGE_QUEUE_CONCURRENCY: "2", IMAGE_QUEUE_WAITING: "0" });
    const { processPhoto: process, ImageQueueFullError: QueueFull } = await import("@/lib/images/process");
    const inputs = await Promise.all(Array.from({ length: 4 }, () => png(200, 150)));
    const results = await Promise.allSettled(inputs.map((i) => process(i)));
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(refused).toHaveLength(2);
    expect(refused.every((r) => r.reason instanceof QueueFull)).toBe(true);
  });

  it.each([
    ["IMAGE_QUEUE_CONCURRENCY", "9", "between 1 and 8"],
    ["IMAGE_QUEUE_CONCURRENCY", "999", "between 1 and 8"],
    ["IMAGE_QUEUE_CONCURRENCY", "0", "between 1 and 8"],
    ["IMAGE_QUEUE_WAITING", "101", "between 0 and 100"],
    ["IMAGE_QUEUE_WAITING", "-1", "between 0 and 100"],
    ["IMAGE_QUEUE_WAITING", "lots", "between 0 and 100"],
  ])("refuses to start with %s=%s", async (name, value, range) => {
    await expect(configWith({ [name]: value })).rejects.toThrow(`${name} must be an integer ${range}`);
  });
});

describe("processPhoto", () => {
  it("produces the three variants at the expected sizes", async () => {
    const out = await processPhoto(await jpeg({ width: 3000, height: 2000 }));
    expect(out.width).toBe(3000);
    expect(out.height).toBe(2000);
    const display = await sharp(out.files.display).metadata();
    const thumb = await sharp(out.files.thumb).metadata();
    expect(Math.max(display.width!, display.height!)).toBe(1600);
    expect(display.format).toBe("webp");
    expect([thumb.width, thumb.height]).toEqual([480, 480]);
    expect((await sharp(out.files.original).metadata()).format).toBe("jpeg");
  });

  it("strips EXIF metadata, GPS included, from every variant", async () => {
    const input = await jpeg({ gps: true });
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const out = await processPhoto(input);
    for (const variant of Object.values(out.files)) {
      const meta = await sharp(variant).metadata();
      expect(meta.exif).toBeUndefined();
    }
  });

  it("accepts PNG and never upscales small images", async () => {
    const out = await processPhoto(await png(400, 300));
    const display = await sharp(out.files.display).metadata();
    expect([display.width, display.height]).toEqual([400, 300]);
  });

  it("decodes HEIC from an iPhone that skipped the conversion", async () => {
    const out = await processPhoto(await readFile("tests/fixtures/sample.heic"));
    expect([out.width, out.height]).toEqual([320, 240]);
    expect((await sharp(out.files.original).metadata()).format).toBe("jpeg");
  });

  it("refuses a HEIC over the pixel limit before decoding it", async () => {
    const limits = config as { maxImagePixels: number };
    const saved = limits.maxImagePixels;
    limits.maxImagePixels = 320 * 240 - 1;
    try {
      await expect(processPhoto(await readFile("tests/fixtures/sample.heic"))).rejects.toThrow("Image too large");
    } finally {
      limits.maxImagePixels = saved;
    }
  });

  it("processes a burst of uploads a few at a time, and every one completes", async () => {
    const inputs = await Promise.all(Array.from({ length: 8 }, () => png(200, 150)));
    const outs = await Promise.all(inputs.map((i) => processPhoto(i)));
    expect(outs.every((o) => o.width === 200)).toBe(true);
  });

  it("asks the 16th of a burst to come back later instead of queueing without end", async () => {
    const inputs = await Promise.all(Array.from({ length: 16 }, () => png(200, 150)));
    const results = await Promise.allSettled(inputs.map((i) => processPhoto(i)));
    const refused = results.filter((r) => r.status === "rejected");
    expect(refused).toHaveLength(1);
    expect((refused[0] as PromiseRejectedResult).reason).toBeInstanceOf(ImageQueueFullError);
    // The queue drained: the next one goes through.
    expect((await processPhoto(inputs[0])).width).toBe(200);
  });

  it("lets the whole burst through once IMAGE_QUEUE_WAITING makes room for it", async () => {
    const limits = config as { imageQueueWaiting: number };
    const saved = limits.imageQueueWaiting;
    limits.imageQueueWaiting = 13;
    try {
      const inputs = await Promise.all(Array.from({ length: 16 }, () => png(200, 150)));
      const outs = await Promise.all(inputs.map((i) => processPhoto(i)));
      expect(outs).toHaveLength(16);
    } finally {
      limits.imageQueueWaiting = saved;
    }
  });

  it("rejects files that aren't images, whatever they claim to be", async () => {
    await expect(processPhoto(Buffer.from("<?php echo 'hi'; ?>"))).rejects.toBeInstanceOf(InvalidImageError);
    await expect(processPhoto(Buffer.from("%PDF-1.7\n%âãÏÓ"))).rejects.toBeInstanceOf(InvalidImageError);
    await expect(processPhoto(Buffer.alloc(0))).rejects.toBeInstanceOf(InvalidImageError);
  });

  it("rejects a truncated image instead of crashing", async () => {
    const full = await jpeg();
    await expect(processPhoto(full.subarray(0, 200))).rejects.toBeInstanceOf(InvalidImageError);
  });

  it("drops anything appended after the image data", async () => {
    const payload = Buffer.from("<script>alert(1)</script>");
    const out = await processPhoto(Buffer.concat([await jpeg(), payload]));
    for (const variant of Object.values(out.files)) expect(variant.includes(payload)).toBe(false);
  });
});

/** Decoded pixels of an encoded image, read as [r, g, b] at (x, y). */
async function pixels(image: Buffer) {
  const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
  return { at, width: info.width, height: info.height };
}

const near = (pixel: number[], rgb: number[], tolerance = 12) => pixel.every((v, i) => Math.abs(v - rgb[i]) <= tolerance);

/** The columns in rows `from`–`to` where `match` holds: the left and right ends, and how many pixels did. */
function span(img: Awaited<ReturnType<typeof pixels>>, from: number, to: number, match: (p: number[]) => boolean) {
  let left = Infinity;
  let right = -Infinity;
  let count = 0;
  for (let y = Math.round(from); y < Math.round(to); y++) {
    for (let x = 0; x < img.width; x++) {
      if (!match(img.at(x, y))) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      count++;
    }
  }
  return { left, right, count };
}

describe("frames drawn by the server", () => {
  const ORANGE = [200, 120, 40];
  const BLUE = [20, 40, 220];
  const logo = () => sharp({ create: { width: 512, height: 512, channels: 4, background: { r: BLUE[0], g: BLUE[1], b: BLUE[2], alpha: 1 } } }).png().toBuffer();
  const look = async (change: Partial<FrameLook> = {}): Promise<FrameLook> => ({ frame: "print", name: "Camille & Léo", date: "20 juin 2026", accent: "#2a6df4", logo: await logo(), ...change });
  const dark = (p: number[]) => Math.max(...p) < 90;

  it("frames every variant like the phones did, and keeps the photo as sent beside them", async () => {
    const input = await jpeg({ width: 1200, height: 900 });
    const out = await processPhoto(input, await look());
    const layout = frameLayout("print", 1200, 900);
    expect([out.width, out.height]).toEqual([layout.width, layout.height]);
    expect([out.width, out.height]).toEqual([1300, 1130]);

    // The original as it came: same size, same colors, no border.
    const unframed = await pixels(out.unframed!);
    expect([unframed.width, unframed.height]).toEqual([1200, 900]);
    expect(near(unframed.at(2, 2), ORANGE)).toBe(true);
    expect((await sharp(out.unframed!).metadata()).format).toBe("jpeg");

    const framed = await pixels(out.files.original);
    // White border, the photo inside it at (50, 50).
    expect(near(framed.at(2, 2), [255, 255, 255], 6)).toBe(true);
    expect(near(framed.at(layout.x + 10, layout.y + 10), ORANGE)).toBe(true);
    expect(near(framed.at(layout.x - 3, layout.y + 400), [255, 255, 255], 6)).toBe(true);
    expect(near(framed.at(650, 450), ORANGE)).toBe(true);

    // The name in dark ink, centered in the upper part of the band, never over the logo.
    const top = layout.y + 900;
    const area = layout.captionHeight;
    const name = span(framed, top + area * 0.25, top + area * 0.55, dark);
    expect(name.count).toBeGreaterThan(500);
    expect(Math.abs((name.left + name.right) / 2 - layout.width / 2)).toBeLessThan(12);
    const logoSize = Math.round(Math.min(900 * 0.1, area * 0.8));
    expect(name.right).toBeLessThan(layout.width - layout.x - logoSize);
    // The date under it, lighter: grey, not black.
    const date = span(framed, top + area * 0.62, top + area * 0.82, (p) => Math.max(...p) < 200 && Math.max(...p) > 90 && Math.max(...p) - Math.min(...p) < 20);
    expect(date.count).toBeGreaterThan(100);
    expect(Math.abs((date.left + date.right) / 2 - layout.width / 2)).toBeLessThan(12);
    // The logo at the right end of the band.
    expect(near(framed.at(layout.width - layout.x - logoSize / 2, Math.round(top + area / 2)), BLUE, 20)).toBe(true);

    // The other variants show the framed photo too.
    const display = await pixels(out.files.display);
    expect([display.width, display.height]).toEqual([1300, 1130]);
    expect(near(display.at(2, 2), [255, 255, 255], 8)).toBe(true);
    expect((await sharp(out.files.thumb).metadata()).width).toBe(480);
  });

  it("reads the photo itself for the analysis, not its frame", async () => {
    const input = await jpeg({ width: 1200, height: 900 });
    const [plain, framed] = await Promise.all([processPhoto(input), processPhoto(input, await look())]);
    expect(framed.analysis).toEqual(plain.analysis);
    expect(plain.unframed).toBeNull();
  });

  it("paints a border in the event color, with the words in the ink that reads on it", async () => {
    const out = await processPhoto(await jpeg({ width: 1200, height: 900 }), await look({ frame: "border", logo: null }));
    const layout = frameLayout("border", 1200, 900);
    expect([out.width, out.height]).toEqual([layout.width, layout.height]);
    const framed = await pixels(out.files.original);
    expect(near(framed.at(2, 2), [0x2a, 0x6d, 0xf4])).toBe(true);
    // #2a6df4 takes white ink (see readableInk), starting at the border's left edge.
    const top = layout.y + 900;
    const words = span(framed, top, top + layout.captionHeight, (p) => Math.min(...p) > 220);
    expect(words.count).toBeGreaterThan(300);
    expect(Math.abs(words.left - layout.x)).toBeLessThan(8);
  });

  it("shrinks a long name until it fits beside the logo, as the phones did", async () => {
    const out = await processPhoto(await jpeg({ width: 1200, height: 900 }), await look({ name: "Le mariage de Camille et Léo, au château, avec tous nos amis", date: "" }));
    const layout = frameLayout("print", 1200, 900);
    const framed = await pixels(out.files.original);
    const name = span(framed, layout.y + 900, layout.height, dark);
    const maxWidth = layout.width - layout.x * 2 - layout.captionHeight * 1.2;
    expect(name.count).toBeGreaterThan(300);
    expect(name.right - name.left).toBeLessThanOrEqual(maxWidth + 2);
  });

  it("writes a Chinese name in a font that has it, not as boxes", async () => {
    const out = await processPhoto(await jpeg({ width: 1200, height: 900 }), await look({ name: "一一一一", date: "", logo: null }));
    const layout = frameLayout("print", 1200, 900);
    const framed = await pixels(out.files.original);
    // 一 is one flat stroke; the box drawn for a missing character is as tall as the letters.
    const rows = Array.from({ length: layout.height - layout.y - 900 }, (_, row) => layout.y + 900 + row).filter((y) => span(framed, y, y + 1, dark).count > 0);
    expect(rows.length).toBeGreaterThan(2);
    expect(rows.length).toBeLessThan(15);
  });

  it("stamps the logo in the photo's corner without changing its size", async () => {
    const out = await processPhoto(await jpeg({ width: 1200, height: 900 }), await look({ frame: "stamp" }));
    expect([out.width, out.height]).toEqual([1200, 900]);
    const framed = await pixels(out.files.original);
    const size = Math.round(900 * 0.16);
    const margin = Math.round(size * 0.25);
    expect(near(framed.at(1200 - margin - size / 2, 900 - margin - size / 2), BLUE, 20)).toBe(true);
    expect(near(framed.at(10, 10), ORANGE)).toBe(true);
  });
});

describe("processLogo", () => {
  it("fits the logo in a transparent 512 px square", async () => {
    const meta = await sharp(await processLogo(await png(800, 200))).metadata();
    expect([meta.width, meta.height, meta.format, meta.hasAlpha]).toEqual([512, 512, "png", true]);
  });

  it("refuses SVG, which could carry scripts into downloadable files", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    await expect(processLogo(svg)).rejects.toBeInstanceOf(InvalidImageError);
  });
});
