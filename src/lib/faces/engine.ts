import "server-only";
import path from "node:path";
import { Worker } from "node:worker_threads";
import sharp from "sharp";
import { config } from "@/lib/config";
import {
  alignedTensor,
  ALIGNED_SIDE,
  decodeDetections,
  DETECT_SIDE,
  DETECT_SIDE_CLOSE,
  detectionTensor,
  normalize,
  photoFaces,
  selfieFace,
  WORK_SIDE,
  type DetectedFace,
  type DetectorOutputs,
  type RgbImage,
} from "./geometry";

/**
 * Faces and their prints, computed on this server: the models are files of the
 * image (assets/faces), run by onnxruntime's WebAssembly build in a worker
 * thread. Nothing is sent anywhere, nothing is written here: the caller decides
 * what to keep (the prints of an event's photos) and what to forget (a selfie).
 */

// Read from disk, never bundled (see next.config.ts for the files the build ships).
const ROOT = process.cwd();
const WORKER_FILE = path.join(/*turbopackIgnore: true*/ ROOT, "src/lib/faces/worker.mjs");
export const MODEL_FILES = {
  detector: path.join(/*turbopackIgnore: true*/ ROOT, "assets/faces/face_detection_yunet_2026may.onnx"),
  recognizer: path.join(/*turbopackIgnore: true*/ ROOT, "assets/faces/face_recognition_sface_2021dec_int8.onnx"),
};

type Model = keyof typeof MODEL_FILES;

/** The worker goes after this long without work: its memory (models included, about 150 MB) goes with it. */
const IDLE_MS = 60_000;
/** Model runs waiting at most; past it, a search gets a 429 instead of piling up. */
const MAX_WAITING = 24;
/** A selfie decoded for its face: large enough for a face filling a third of it. */
const SELFIE_SIDE = 1024;

export class FaceEngineBusyError extends Error {}
export class FaceImageError extends Error {}

interface Job {
  model: Model;
  input: Float32Array;
  dims: number[];
  /** Searches (a guest waits) go before indexing (nobody does). */
  priority: number;
  resolve: (out: DetectorOutputs) => void;
  reject: (error: Error) => void;
}

class Engine {
  private worker: Worker | undefined;
  private queue: Job[] = [];
  private current: Job | undefined;
  private idle: NodeJS.Timeout | undefined;
  private nextId = 1;
  private currentId = 0;

  run(model: Model, input: Float32Array, dims: number[], priority: number): Promise<DetectorOutputs> {
    if (this.queue.length >= MAX_WAITING) return Promise.reject(new FaceEngineBusyError());
    return new Promise((resolve, reject) => {
      const job: Job = { model, input, dims, priority, resolve, reject };
      // After the jobs of the same priority or higher: first come, first served within a priority.
      const at = this.queue.findIndex((j) => j.priority < priority);
      if (at === -1) this.queue.push(job);
      else this.queue.splice(at, 0, job);
      this.pump();
    });
  }

  /** Whether the worker is up (for the admin's status and the tests). */
  get running(): boolean {
    return this.worker !== undefined;
  }

  /** Ends the worker now (tests, shutdown); the next run starts a new one. */
  async stop(): Promise<void> {
    clearTimeout(this.idle);
    const worker = this.worker;
    this.worker = undefined;
    const job = this.current;
    this.current = undefined;
    job?.reject(new Error("Face worker stopped"));
    await worker?.terminate();
    this.pump();
  }

  private pump(): void {
    if (this.current || this.queue.length === 0) return;
    clearTimeout(this.idle);
    const job = this.queue.shift()!;
    this.current = job;
    this.currentId = this.nextId++;
    const worker = this.ensureWorker();
    worker.postMessage({ id: this.currentId, model: job.model, input: job.input, dims: job.dims }, [job.input.buffer as ArrayBuffer]);
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(WORKER_FILE, { workerData: { models: MODEL_FILES } });
    worker.unref();
    worker.on("message", (message: { id: number; outputs?: DetectorOutputs; error?: string }) => {
      if (message.id !== this.currentId || !this.current) return;
      const job = this.current;
      this.current = undefined;
      if (message.error || !message.outputs) job.reject(new Error(message.error ?? "No output"));
      else job.resolve(message.outputs);
      this.afterJob();
    });
    const fail = (error: Error) => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      const job = this.current;
      this.current = undefined;
      job?.reject(error);
      this.afterJob();
    };
    worker.on("error", fail);
    worker.on("exit", (code) => fail(new Error(`Face worker stopped (${code})`)));
    this.worker = worker;
    return worker;
  }

  private afterJob(): void {
    if (this.queue.length > 0) return this.pump();
    clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.stop(), IDLE_MS);
    this.idle.unref();
  }
}

const globalForEngine = globalThis as unknown as { guestrollFaceEngine?: Engine };
export const faceEngine = (globalForEngine.guestrollFaceEngine ??= new Engine());

async function decode(input: Buffer, side: number): Promise<RgbImage> {
  try {
    const { data, info } = await sharp(input, { limitInputPixels: config.maxImagePixels, animated: false })
      .rotate()
      .resize(side, side, { fit: "inside", withoutEnlargement: true })
      .removeAlpha()
      .toColourspace("srgb")
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 3) throw new FaceImageError();
    return { data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height };
  } catch {
    throw new FaceImageError();
  }
}

async function detect(work: RgbImage, side: number, priority: number): Promise<DetectedFace[]> {
  const scale = Math.min(1, side / Math.max(work.width, work.height));
  const width = Math.max(1, Math.round(work.width * scale));
  const height = Math.max(1, Math.round(work.height * scale));
  const small =
    scale === 1
      ? work
      : await sharp(work.data, { raw: { width: work.width, height: work.height, channels: 3 } })
          .resize(width, height, { fit: "fill" })
          .raw()
          .toBuffer()
          .then((data) => ({ data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width, height }));
  const tensor = detectionTensor(small);
  const out = await faceEngine.run("detector", tensor.data, [1, 3, tensor.height, tensor.width], priority);
  return decodeDetections(out, tensor.width, tensor.height, scale, 0.5);
}

/** Faces of an image, at the usual size, then closer up when that finds none. */
async function findFaces(work: RgbImage, priority: number): Promise<DetectedFace[]> {
  const faces = await detect(work, DETECT_SIDE, priority);
  if (faces.length > 0 || Math.max(work.width, work.height) <= DETECT_SIDE_CLOSE) return faces;
  return detect(work, DETECT_SIDE_CLOSE, priority);
}

async function printOf(work: RgbImage, face: DetectedFace, priority: number): Promise<Float32Array> {
  const out = await faceEngine.run("recognizer", alignedTensor(work, face.landmarks), [1, 3, ALIGNED_SIDE, ALIGNED_SIDE], priority);
  const raw = Object.values(out)[0];
  return normalize(raw);
}

/** The prints of an event photo's faces (from its display copy); none for a photo without a clear face. */
export async function photoPrints(file: Buffer): Promise<Float32Array[]> {
  const work = await decode(file, WORK_SIDE);
  const faces = photoFaces(await findFaces(work, 0));
  const prints: Float32Array[] = [];
  for (const face of faces) prints.push(await printOf(work, face, 0));
  return prints;
}

export type SelfieResult = { ok: true; print: Float32Array } | { ok: false; reason: "no_face" | "several_faces" };

/**
 * The print of the one face of a selfie. The decoded pixels only live in this
 * call: once it returns, the caller holds 128 numbers and nothing else.
 */
export async function selfiePrint(file: Buffer): Promise<SelfieResult> {
  const work = await decode(file, SELFIE_SIDE);
  const verdict = selfieFace(await findFaces(work, 1));
  if (!verdict.ok) return verdict;
  return { ok: true, print: await printOf(work, verdict.face, 1) };
}
