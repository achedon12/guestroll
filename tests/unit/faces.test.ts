import { describe, expect, it } from "vitest";
import { readSearchForm } from "@/lib/faces/consent";
import {
  ALIGNED_LANDMARKS,
  bufferToPrint,
  decodeDetections,
  detectionTensor,
  MATCH_THRESHOLD,
  matchPhotos,
  MAX_RESULTS,
  MIN_FACE_PX,
  normalize,
  photoFaces,
  printToBuffer,
  selfieFace,
  similarity,
  similarityTransform,
  suppress,
  type DetectedFace,
} from "@/lib/faces/geometry";
import { canSearchFaces, faceIndexing, facePrintsExpireAt, faceResultVisible, faceSearchOpen, type PolicyEvent } from "@/lib/policy";

const face = (x: number, width: number, score = 0.95): DetectedFace => ({ score, box: [x, 10, width, width * 1.2], landmarks: [] });

/** A unit print pointing at `angle` radians in the first two dimensions: the cosine of two is the cosine of their angle. */
const at = (angle: number) => {
  const v = new Float32Array(128);
  v[0] = Math.cos(angle);
  v[1] = Math.sin(angle);
  return v;
};

describe("matching threshold", () => {
  it("is stricter than OpenCV's balanced 0.363", () => {
    expect(MATCH_THRESHOLD).toBeGreaterThan(0.363);
    expect(MATCH_THRESHOLD).toBeLessThan(0.7);
  });

  it("keeps a photo only from the threshold up, once, at its closest face, best first", () => {
    const query = at(0);
    const close = Math.acos(0.8);
    const edge = Math.acos(MATCH_THRESHOLD);
    const prints = [
      { photoId: "a", print: at(Math.acos(0.3)) },
      { photoId: "a", print: at(Math.acos(0.6)) },
      { photoId: "b", print: at(close) },
      { photoId: "c", print: at(edge + 0.01) },
      { photoId: "d", print: at(edge - 0.001) },
    ];
    expect(matchPhotos(query, prints)).toEqual(["b", "a", "d"]);
    expect(matchPhotos(query, prints, 0.9)).toEqual([]);
  });

  it("caps the answer", () => {
    const prints = Array.from({ length: MAX_RESULTS + 50 }, (_, i) => ({ photoId: `p${i}`, print: at(0.01) }));
    expect(matchPhotos(at(0), prints)).toHaveLength(MAX_RESULTS);
  });

  it("compares unit-length prints, stored and read back exactly", () => {
    const raw = Float32Array.from({ length: 128 }, (_, i) => Math.sin(i) * 3);
    const print = normalize(raw);
    expect(similarity(print, print)).toBeCloseTo(1, 5);
    const stored = printToBuffer(print);
    expect(stored.byteLength).toBe(512);
    expect(Array.from(bufferToPrint(stored))).toEqual(Array.from(print));
  });
});

describe("faces kept", () => {
  it("drops small or doubtful faces of a photo", () => {
    expect(photoFaces([face(0, MIN_FACE_PX - 1), face(100, MIN_FACE_PX), face(200, 120, 0.7)])).toEqual([face(100, MIN_FACE_PX)]);
  });

  it("takes the one clear face of a selfie, refuses none or several", () => {
    expect(selfieFace([])).toEqual({ ok: false, reason: "no_face" });
    expect(selfieFace([face(0, 60)])).toEqual({ ok: false, reason: "no_face" });
    expect(selfieFace([face(0, 300, 0.85)])).toEqual({ ok: false, reason: "no_face" });
    expect(selfieFace([face(0, 300), face(400, 200)])).toEqual({ ok: false, reason: "several_faces" });
    // Someone far behind: still the guest's selfie.
    expect(selfieFace([face(0, 300), face(400, 60)])).toEqual({ ok: true, face: face(0, 300) });
  });

  it("removes a face seen twice", () => {
    const strong = face(10, 100, 0.95);
    const echo = face(15, 100, 0.85);
    expect(suppress([echo, strong, face(300, 100)])).toEqual([strong, face(300, 100)]);
  });
});

describe("detector input and output", () => {
  it("pads to the strides and swaps to BGR planes", () => {
    const image = { data: new Uint8Array([10, 20, 30, 40, 50, 60]), width: 2, height: 1 };
    const t = detectionTensor(image);
    expect([t.width, t.height]).toEqual([32, 32]);
    const plane = 32 * 32;
    expect([t.data[0], t.data[plane], t.data[2 * plane]]).toEqual([30, 20, 10]);
    expect([t.data[1], t.data[plane + 1], t.data[2 * plane + 1]]).toEqual([60, 50, 40]);
  });

  it("reads a face from the anchors, back in the work image's coordinates", () => {
    const width = 64;
    const height = 64;
    const out: Record<string, Float32Array> = {};
    for (const s of [8, 16, 32]) {
      const n = (width / s) * (height / s);
      out[`cls_${s}`] = new Float32Array(n);
      out[`obj_${s}`] = new Float32Array(n);
      out[`bbox_${s}`] = new Float32Array(n * 4);
      out[`kps_${s}`] = new Float32Array(n * 10);
    }
    // One anchor of stride 16, row 1, column 2: a 32 px face centred on (40, 24).
    const i = 1 * 4 + 2;
    out.cls_16[i] = 0.9;
    out.obj_16[i] = 0.9;
    out.bbox_16.set([0.5, 0.5, Math.log(2), Math.log(2)], i * 4);
    const faces = decodeDetections(out, width, height, 0.5);
    expect(faces).toHaveLength(1);
    expect(faces[0].score).toBeCloseTo(0.9);
    expect(faces[0].box.map((v) => Math.round(v))).toEqual([48, 16, 64, 64]);
    out.cls_16[i] = 0.5;
    expect(decodeDetections(out, width, height, 0.5)).toHaveLength(0);
  });

  it("aligns landmarks onto SFace's template", () => {
    // The template turned 30°, doubled and moved: the transform undoes exactly that.
    const angle = Math.PI / 6;
    const src = ALIGNED_LANDMARKS.map(([x, y]) => [2 * (x * Math.cos(angle) - y * Math.sin(angle)) + 50, 2 * (x * Math.sin(angle) + y * Math.cos(angle)) + 20] as [number, number]);
    const { a, b, tx, ty } = similarityTransform(src, ALIGNED_LANDMARKS);
    for (let k = 0; k < src.length; k++) {
      const [x, y] = src[k];
      expect(a * x - b * y + tx).toBeCloseTo(ALIGNED_LANDMARKS[k][0], 4);
      expect(b * x + a * y + ty).toBeCloseTo(ALIGNED_LANDMARKS[k][1], 4);
    }
  });
});

describe("consent", () => {
  const selfie = () => new File([new Uint8Array([1, 2, 3])], "selfie.jpg", { type: "image/jpeg" });
  const form = (entries: [string, string | File][]) => {
    const f = new FormData();
    for (const [k, v] of entries) f.append(k, v);
    return f;
  };

  it("needs an explicit yes before the selfie is read", () => {
    expect(readSearchForm(form([["selfie", selfie()]]))).toEqual({ ok: false, field: "consent" });
    for (const value of ["", "no", "true", "on", "YES"]) expect(readSearchForm(form([["consent", value], ["selfie", selfie()]]))).toEqual({ ok: false, field: "consent" });
    expect(readSearchForm(form([["consent", "yes"], ["consent", "no"], ["selfie", selfie()]]))).toEqual({ ok: false, field: "consent" });
    expect(readSearchForm(form([["consent", "yes"]]))).toEqual({ ok: false, field: "selfie" });
    expect(readSearchForm(form([["consent", "yes"], ["selfie", new File([], "empty.jpg")]]))).toEqual({ ok: false, field: "selfie" });
    expect(readSearchForm(form([["consent", "yes"], ["selfie", selfie()]])).ok).toBe(true);
  });
});

describe("face search policy", () => {
  const DAY = 86_400_000;
  const on = { enabled: true, keepDays: 7 };
  const base: PolicyEvent = { id: "e1", accessCodeHash: null, uploadsOpen: true, uploadsCloseAt: null, maxPhotosPerGuest: 0, sharedAlbum: "during", faceSearch: true };
  const guest = { guestId: "g1", unlocked: ["e1"] };

  it("is off unless the instance and the hosts both turn it on", () => {
    expect(faceIndexing(base, on)).toBe(true);
    expect(faceIndexing(base, { ...on, enabled: false })).toBe(false);
    expect(faceIndexing({ ...base, faceSearch: false }, on)).toBe(false);
    expect(faceIndexing({ ...base, faceSearch: undefined }, on)).toBe(false);
  });

  it("analyses nothing with a private album", () => {
    expect(faceIndexing({ ...base, sharedAlbum: "off" }, on)).toBe(false);
    expect(faceIndexing({ ...base, sharedAlbum: undefined }, on)).toBe(false);
  });

  it("stops, and the prints go, a few days after the event ended", () => {
    const endedAt = 1_000 * DAY;
    const ended = { ...base, endedAt };
    expect(facePrintsExpireAt(base, 7)).toBeNull();
    expect(facePrintsExpireAt(ended, 7)).toBe(endedAt + 7 * DAY);
    expect(faceIndexing(ended, on, endedAt + 7 * DAY - 1)).toBe(true);
    expect(faceIndexing(ended, on, endedAt + 7 * DAY)).toBe(false);
    expect(faceIndexing(ended, { ...on, keepDays: 0 }, endedAt)).toBe(false);
  });

  it("opens the search when the album is shared: at once, or once the event ended", () => {
    expect(faceSearchOpen(base, on)).toBe(true);
    const after = { ...base, sharedAlbum: "after" as const };
    expect(faceIndexing(after, on)).toBe(true);
    expect(faceSearchOpen(after, on)).toBe(false);
    expect(faceSearchOpen({ ...after, endedAt: Date.now() - 1000 }, on)).toBe(true);
  });

  it("lets only a guest of the event search, never the booth or a visitor", () => {
    expect(canSearchFaces(base, guest, on)).toBe(true);
    expect(canSearchFaces(base, { ...guest, booth: true }, on)).toBe(false);
    expect(canSearchFaces(base, { unlocked: ["e1"] }, on)).toBe(false);
    expect(canSearchFaces(base, { ...guest, unlocked: [] }, on)).toBe(false);
    expect(canSearchFaces(base, { unlocked: [], admin: { all: true } }, on)).toBe(false);
    expect(canSearchFaces(base, { ...guest, unlocked: [], shares: [{ shareId: "s", eventId: "e1", allowDownload: true, favoritesOnly: false }] }, on)).toBe(false);
  });

  it("shows only visible photos the guest may see, never a pending one, a video or another event's", () => {
    const photo = { eventId: "e1", guestId: "someone", status: "visible" as const };
    expect(faceResultVisible(base, photo, guest)).toBe(true);
    expect(faceResultVisible(base, { ...photo, status: "pending" }, guest)).toBe(false);
    expect(faceResultVisible(base, { ...photo, status: "pending", guestId: "g1" }, guest)).toBe(false);
    expect(faceResultVisible(base, { ...photo, status: "hidden" }, guest)).toBe(false);
    expect(faceResultVisible(base, { ...photo, mediaType: "video/mp4" }, guest)).toBe(false);
    expect(faceResultVisible(base, { ...photo, eventId: "e2" }, guest)).toBe(false);
    // An album that isn't shared shows the guest's own photos only, here too.
    expect(faceResultVisible({ ...base, sharedAlbum: "off" }, photo, guest)).toBe(false);
    expect(faceResultVisible({ ...base, sharedAlbum: "off" }, { ...photo, guestId: "g1" }, guest)).toBe(true);
    // An admin session in the same browser grants nothing more.
    expect(faceResultVisible({ ...base, sharedAlbum: "off" }, photo, { ...guest, admin: { all: true } })).toBe(false);
  });
});
