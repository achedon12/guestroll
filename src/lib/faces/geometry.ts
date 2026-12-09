/**
 * The arithmetic around the two face models, kept free of I/O so every
 * threshold is unit-tested: building their input tensors, reading the
 * detector's output, aligning a face, comparing two prints.
 *
 * Detector: YuNet (OpenCV Zoo, MIT). Prints: SFace (OpenCV Zoo, Apache 2.0),
 * 128 numbers per face, compared by cosine similarity. See docs/security.md.
 */

/** Longest side the detector looks at. YuNet finds faces of about 10 to 300 px at that size. */
export const DETECT_SIDE = 640;
/** A second, smaller look when the first finds nothing: a close-up face is larger than YuNet's range at 640. */
export const DETECT_SIDE_CLOSE = 320;
/** Longest side of the image faces are cut from: the display copy every photo has. */
export const WORK_SIDE = 1600;

/** Detector confidence a face needs. Measured: real faces score 0.9 or more, a patterned tie 0.65. */
export const MIN_DETECTION_SCORE = 0.8;
/** Boxes overlapping more than this are the same face seen twice. */
export const NMS_IOU = 0.3;
/**
 * Width (px, in the work image) under which a face of a photo isn't kept: too
 * few pixels for a print to be told apart from someone else's. Measured: a face
 * 30 px wide matched its own portrait at 0.41 only, under the threshold anyway.
 */
export const MIN_FACE_PX = 40;

/** A selfie must show one clear face: higher confidence, larger. */
export const SELFIE_MIN_SCORE = 0.9;
export const SELFIE_MIN_FACE_PX = 80;
/** A second face at least this share of the largest one's width: whose photos would we look for? */
export const SELFIE_OTHER_FACE_SHARE = 0.5;

/**
 * Cosine similarity from which two prints are the same person. OpenCV's own
 * figure for SFace is 0.363 (99.4 % right on the LFW benchmark); 0.5 is
 * deliberately stricter: a missed photo costs less than someone else's.
 * Measured on public-domain portraits: the same person years apart 0.62 to
 * 0.83, different people 0.32 at most.
 */
export const MATCH_THRESHOLD = 0.5;

/** At most this many photos in one answer. */
export const MAX_RESULTS = 200;

export const PRINT_LENGTH = 128;
export const ALIGNED_SIDE = 112;

/** Pixels, 3 bytes each (RGB), row after row. */
export interface RgbImage {
  data: Uint8Array;
  width: number;
  height: number;
}

export interface DetectedFace {
  score: number;
  /** x, y, width, height, in the coordinates of the image the caller passed on. */
  box: [number, number, number, number];
  /** Right eye, left eye, nose tip, right and left mouth corners (as YuNet names them). */
  landmarks: [number, number][];
}

/**
 * YuNet's input: BGR planes, raw 0-255 values, padded to a multiple of 32
 * (its strides). `scale` maps the detection image back to the work image.
 */
export function detectionTensor(image: RgbImage): { data: Float32Array; width: number; height: number } {
  const width = Math.ceil(image.width / 32) * 32;
  const height = Math.ceil(image.height / 32) * 32;
  const plane = width * height;
  const data = new Float32Array(3 * plane);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const i = (y * image.width + x) * 3;
      const o = y * width + x;
      data[o] = image.data[i + 2];
      data[plane + o] = image.data[i + 1];
      data[2 * plane + o] = image.data[i];
    }
  }
  return { data, width, height };
}

/** The twelve outputs of YuNet, by name (`cls_8`, `obj_16`, `bbox_32`, `kps_8`…). */
export type DetectorOutputs = Record<string, Float32Array>;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * Faces from YuNet's outputs for a `width` × `height` input, mapped to the work
 * image by dividing by `scale`, the strongest first, overlaps removed.
 */
export function decodeDetections(out: DetectorOutputs, width: number, height: number, scale: number, minScore = MIN_DETECTION_SCORE): DetectedFace[] {
  const faces: DetectedFace[] = [];
  for (const stride of [8, 16, 32]) {
    const cls = out[`cls_${stride}`];
    const obj = out[`obj_${stride}`];
    const bbox = out[`bbox_${stride}`];
    const kps = out[`kps_${stride}`];
    if (!cls || !obj || !bbox || !kps) continue;
    const cols = width / stride;
    const rows = height / stride;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        const score = Math.sqrt(clamp01(cls[i]) * clamp01(obj[i]));
        if (!(score >= minScore)) continue;
        const cx = (c + bbox[i * 4]) * stride;
        const cy = (r + bbox[i * 4 + 1]) * stride;
        const w = Math.exp(bbox[i * 4 + 2]) * stride;
        const h = Math.exp(bbox[i * 4 + 3]) * stride;
        const landmarks: [number, number][] = [];
        for (let n = 0; n < 5; n++) landmarks.push([((kps[i * 10 + 2 * n] + c) * stride) / scale, ((kps[i * 10 + 2 * n + 1] + r) * stride) / scale]);
        faces.push({ score, box: [(cx - w / 2) / scale, (cy - h / 2) / scale, w / scale, h / scale], landmarks });
      }
    }
  }
  return suppress(faces);
}

export function iou(a: DetectedFace["box"], b: DetectedFace["box"]): number {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

/** Non-maximum suppression: the strongest of overlapping boxes. */
export function suppress(faces: DetectedFace[], threshold = NMS_IOU): DetectedFace[] {
  const kept: DetectedFace[] = [];
  for (const face of [...faces].sort((a, b) => b.score - a.score)) {
    if (kept.every((k) => iou(k.box, face.box) < threshold)) kept.push(face);
  }
  return kept;
}

/** The faces of an event photo worth a print: confident enough, and large enough. */
export function photoFaces(faces: DetectedFace[]): DetectedFace[] {
  return faces.filter((f) => f.score >= MIN_DETECTION_SCORE && f.box[2] >= MIN_FACE_PX);
}

export type SelfieVerdict = { ok: true; face: DetectedFace } | { ok: false; reason: "no_face" | "several_faces" };

/**
 * The one face of a selfie: the largest clear one. Another face almost as
 * large means a photo of several people: refused rather than guess whose
 * photos the guest is after.
 */
export function selfieFace(faces: DetectedFace[]): SelfieVerdict {
  const clear = faces.filter((f) => f.score >= SELFIE_MIN_SCORE && f.box[2] >= SELFIE_MIN_FACE_PX).sort((a, b) => b.box[2] - a.box[2]);
  if (clear.length === 0) return { ok: false, reason: "no_face" };
  const [largest] = clear;
  const others = faces.filter((f) => f !== largest && f.score >= MIN_DETECTION_SCORE && f.box[2] >= largest.box[2] * SELFIE_OTHER_FACE_SHARE);
  return others.length > 0 ? { ok: false, reason: "several_faces" } : { ok: true, face: largest };
}

/** Where SFace expects the five landmarks in its 112 × 112 input (OpenCV's alignCrop). */
export const ALIGNED_LANDMARKS: [number, number][] = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

/** `dst = [a -b; b a] · src + t`: rotation, uniform scale and shift, least squares. */
export interface Similarity {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

export function similarityTransform(src: [number, number][], dst: [number, number][]): Similarity {
  const n = src.length;
  let sx = 0;
  let sy = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    sx += src[i][0];
    sy += src[i][1];
    dx += dst[i][0];
    dy += dst[i][1];
  }
  sx /= n;
  sy /= n;
  dx /= n;
  dy /= n;
  let dot = 0;
  let cross = 0;
  let norm = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i][0] - sx;
    const py = src[i][1] - sy;
    const qx = dst[i][0] - dx;
    const qy = dst[i][1] - dy;
    dot += px * qx + py * qy;
    cross += px * qy - py * qx;
    norm += px * px + py * py;
  }
  const a = norm > 0 ? dot / norm : 1;
  const b = norm > 0 ? cross / norm : 0;
  return { a, b, tx: dx - (a * sx - b * sy), ty: dy - (b * sx + a * sy) };
}

/**
 * SFace's input for one face: the face turned upright and scaled so its
 * landmarks land on `ALIGNED_LANDMARKS`, sampled bilinearly from the work
 * image, as RGB planes of raw 0-255 values.
 */
export function alignedTensor(image: RgbImage, landmarks: [number, number][]): Float32Array {
  const { a, b, tx, ty } = similarityTransform(landmarks, ALIGNED_LANDMARKS);
  const det = a * a + b * b || 1;
  const side = ALIGNED_SIDE;
  const plane = side * side;
  const out = new Float32Array(3 * plane);
  const { data, width, height } = image;
  const at = (x: number, y: number, ch: number) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : data[(y * width + x) * 3 + ch]);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      // Inverse of the similarity: where this output pixel comes from.
      const u = x - tx;
      const v = y - ty;
      const X = (a * u + b * v) / det;
      const Y = (-b * u + a * v) / det;
      const x0 = Math.floor(X);
      const y0 = Math.floor(Y);
      const fx = X - x0;
      const fy = Y - y0;
      for (let ch = 0; ch < 3; ch++) {
        out[ch * plane + y * side + x] =
          at(x0, y0, ch) * (1 - fx) * (1 - fy) + at(x0 + 1, y0, ch) * fx * (1 - fy) + at(x0, y0 + 1, ch) * (1 - fx) * fy + at(x0 + 1, y0 + 1, ch) * fx * fy;
      }
    }
  }
  return out;
}

/** Unit length, so the cosine is a plain dot product. */
export function normalize(print: ArrayLike<number>): Float32Array {
  let sum = 0;
  for (let i = 0; i < print.length; i++) sum += print[i] * print[i];
  const norm = Math.sqrt(sum) || 1;
  const out = new Float32Array(print.length);
  for (let i = 0; i < print.length; i++) out[i] = print[i] / norm;
  return out;
}

/** Cosine similarity of two unit-length prints. */
export function similarity(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

/**
 * The photos whose prints match `query`, best match first: a photo counts
 * once, at its closest face, and only from `threshold` up.
 */
export function matchPhotos(query: Float32Array, prints: Iterable<{ photoId: string; print: Float32Array }>, threshold = MATCH_THRESHOLD, limit = MAX_RESULTS): string[] {
  const best = new Map<string, number>();
  for (const { photoId, print } of prints) {
    const score = similarity(query, print);
    if (score >= threshold && score > (best.get(photoId) ?? -1)) best.set(photoId, score);
  }
  return [...best.entries()]
    .sort((x, y) => y[1] - x[1])
    .slice(0, limit)
    .map(([id]) => id);
}

/** Prints are stored as 128 float32 numbers (512 bytes). */
export function printToBuffer(print: Float32Array): Buffer {
  return Buffer.from(print.buffer.slice(print.byteOffset, print.byteOffset + print.byteLength));
}

export function bufferToPrint(buffer: Uint8Array): Float32Array {
  const copy = new Uint8Array(buffer.byteLength);
  copy.set(buffer);
  return new Float32Array(copy.buffer);
}
