import "server-only";
import fs from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import sharp from "sharp";
import { config } from "@/lib/config";

/**
 * The nudity check: NSFWJS's MobileNetV2 (MIT, see assets/models/nsfw-mobilenet-v2/LICENSE),
 * 2.6 MB of weights shipped with the app and run by TensorFlow.js on its
 * WebAssembly backend, the same on amd64 and arm64. No native binary, no
 * download, no third party: the photo never leaves the server.
 *
 * The model runs in a worker thread, started on the first photo to check and
 * ended after a minute without one: about 150 MB while it runs, nothing
 * otherwise. One photo at a time.
 */

const MODEL_DIR = path.join(process.cwd(), "assets", "models", "nsfw-mobilenet-v2");
const WORKER_FILE = path.join(process.cwd(), "src", "lib", "moderation", "nudity-worker.cjs");
const SIZE = 224;
/** The thread ends after this long without a photo to check. */
const IDLE_MS = 60_000;
/** A photo that takes longer means a stuck thread: it is ended, the photo tried again later. */
const TIMEOUT_MS = 60_000;

let available: boolean | undefined;

/** Whether this server can run the check: allowed (`NUDITY_DETECTION`) and shipped with its model. */
export function nudityAvailable(): boolean {
  if (!config.nudityDetection) return false;
  available ??= fs.existsSync(path.join(MODEL_DIR, "model.json")) && fs.existsSync(path.join(MODEL_DIR, "weights.bin")) && fs.existsSync(WORKER_FILE);
  return available;
}

type Scores = Record<"drawing" | "hentai" | "neutral" | "porn" | "sexy", number>;
type Pending = { resolve: (scores: Scores) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };

let worker: Worker | null = null;
let idle: NodeJS.Timeout | null = null;
let nextId = 0;
const pending = new Map<number, Pending>();

function stop(reason: Error) {
  const w = worker;
  worker = null;
  if (idle) clearTimeout(idle);
  idle = null;
  for (const [id, p] of pending) {
    clearTimeout(p.timer);
    p.reject(reason);
    pending.delete(id);
  }
  void w?.terminate();
}

function start(): Worker {
  // The JS heap of the thread is capped; the model's tensors live in WebAssembly memory beside it.
  // Started from a line of code that requires the file: given the path, the
  // bundler would compile the worker into a chunk of its own, and its packages
  // (WebAssembly files read from disk) would no longer resolve.
  const w = new Worker(`require(${JSON.stringify(WORKER_FILE)})`, { eval: true, workerData: { modelDir: MODEL_DIR }, resourceLimits: { maxOldGenerationSizeMb: 128 } });
  w.unref();
  w.on("message", (message: { id: number; scores?: Scores; error?: string }) => {
    const p = pending.get(message.id);
    if (!p) return;
    pending.delete(message.id);
    clearTimeout(p.timer);
    if (message.scores) p.resolve(message.scores);
    else p.reject(new Error(message.error ?? "nudity check failed"));
  });
  w.on("error", (error) => {
    if (worker === w) stop(error);
  });
  w.on("exit", () => {
    if (worker === w) stop(new Error("nudity check stopped"));
  });
  return w;
}

/** The model's five scores for raw RGB pixels, SIZE × SIZE. */
function infer(pixels: Uint8Array): Promise<Scores> {
  worker ??= start();
  if (idle) clearTimeout(idle);
  idle = null;
  const id = nextId++;
  const w = worker;
  return new Promise<Scores>((resolve, reject) => {
    const timer = setTimeout(() => stop(new Error("nudity check timed out")), TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    w.postMessage({ id, pixels }, [pixels.buffer as ArrayBuffer]);
  }).finally(() => {
    if (worker && pending.size === 0) {
      idle = setTimeout(() => stop(new Error("idle")), IDLE_MS);
      idle.unref();
    }
  });
}

/**
 * Explicit or suggestive, as one probability: explicit classes count fully,
 * "sexy" (underwear, a low neckline, swimwear) by half, so a beach party alone
 * stays under the flag.
 */
export function nudityScore(scores: Scores): number {
  return Math.min(100, Math.round((scores.porn + scores.hentai + scores.sexy / 2) * 100));
}

/** Nudity probability in percent of an encoded image (the 1600 px display copy is plenty). */
export async function checkNudity(image: Buffer): Promise<number> {
  // Stretched to the square, as the model was trained (no crop: a corner can matter).
  const pixels = await sharp(image).rotate().resize(SIZE, SIZE, { fit: "fill" }).removeAlpha().toColourspace("srgb").raw().toBuffer();
  return nudityScore(await infer(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength).slice()));
}

/** Ends the thread now (tests, shutdown). */
export function stopNudityCheck(): void {
  stop(new Error("stopped"));
}
