import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { config } from "@/lib/config";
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
