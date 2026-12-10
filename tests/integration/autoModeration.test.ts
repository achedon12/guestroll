import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
afterEach(async () => {
  const { stopNudityCheck } = await import("@/lib/moderation/nudity");
  stopNudityCheck();
  env?.cleanup();
  env = undefined;
});

// Like a photo: large shapes (what the hash sees) and fine detail (what blur erases).
const scene = (seed: number, { light = 1 } = {}) => {
  const stripes = Array.from({ length: 150 }, (_, i) => `<rect x="${i * 8}" y="0" width="3" height="900" fill="#222" opacity="0.5"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">
    <rect width="1200" height="900" fill="#d8c3a5"/>
    <circle cx="${300 + seed * 60}" cy="${380 + seed * 20}" r="${260 - seed * 10}" fill="#8e5d3b"/>
    <rect x="${700 - seed * 50}" y="420" width="420" height="420" fill="#2f4858"/>
    ${stripes}
  </svg>`;
  return sharp(Buffer.from(svg)).linear(light, 0).jpeg({ quality: 90 }).toBuffer();
};
const blurred = async (seed: number) => sharp(await scene(seed)).blur(8).jpeg().toBuffer();
// A night shot gone wrong: the room barely there, a few lights.
const dark = async (seed: number) => {
  const lights = Array.from({ length: 6 }, (_, i) => `<circle cx="${100 + i * 180 + seed * 10}" cy="${150 + (i % 3) * 250}" r="${18 + i * 3}" fill="#fff6d0"/>`).join("");
  return sharp(await scene(seed, { light: 0.1 }))
    .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">${lights}</svg>`) }])
    .jpeg()
    .toBuffer();
};
const burnt = async (seed: number) => sharp(await scene(seed)).linear(0.4, 185).jpeg().toBuffer();
// A pocket: dark fabric, a little sensor noise.
const pocket = () =>
  sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 18, g: 16, b: 20 }, noise: { type: "gaussian", mean: 18, sigma: 3 } } })
    .jpeg()
    .toBuffer();

async function setup(autoModeration: Record<string, string> = {}, extra: Record<string, string> = {}) {
  env = await freshEnv(extra);
  const events = await import("@/lib/events");
  const photos = await import("@/lib/photos");
  const review = await import("@/lib/moderation/review");
  const queue = await import("@/lib/moderation/queue");
  const { processPhoto } = await import("@/lib/images/process");
  const { writePhotoFiles } = await import("@/lib/storage/files");
  const event = events.createEvent({ name: "Party", autoModeration: JSON.stringify(autoModeration) });
  let n = 0;
  const upload = async (input: Buffer, { trusted = false } = {}) => {
    const p = await processPhoto(input);
    const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
    await writePhotoFiles(event.id, id, p.files);
    const row = photos.insertPhoto({ id, eventId: event.id, guestId: `g${n}`, guestName: null, width: p.width, height: p.height, bytes: 1, status: "visible", analysis: p.analysis, moderate: events.getEventById(event.id)!, trusted });
    // Distinct times: duplicates point at the earlier shot.
    await new Promise((r) => setTimeout(r, 3));
    return row;
  };
  const list = (reason?: Parameters<typeof review.reviewFilter>[1]) => {
    const e = events.getEventById(event.id)!;
    const ctx = review.reviewContext(e);
    const rows = photos.listPhotos(e, "album", { review: review.reviewFilter(ctx, reason) });
    return review.withReview(
      rows.map((p) => photos.toPhotoDto(p, { admin: { all: true } })),
      rows,
      ctx,
    );
  };
  return { events, photos, review, queue, event, upload, list };
}

describe("automatic moderation", () => {
  it("measures blur, exposure and pocket shots on real images", async () => {
    const { analyze, BLURRY_BELOW, BRIGHT_ABOVE, DARK_BELOW, UNIFORM_BELOW } = await import("@/lib/images/analysis");
    const good = await analyze(await scene(0));
    expect(good.sharpness).toBeGreaterThan(BLURRY_BELOW);
    expect(good.brightness).toBeGreaterThan(DARK_BELOW);
    expect(good.brightness).toBeLessThan(BRIGHT_ABOVE);
    expect(good.contrast).toBeGreaterThan(UNIFORM_BELOW);
    expect((await analyze(await blurred(0))).sharpness).toBeLessThan(BLURRY_BELOW);
    const night = await analyze(await dark(0));
    expect(night.brightness).toBeLessThan(DARK_BELOW);
    expect(night.contrast).toBeGreaterThanOrEqual(UNIFORM_BELOW / 4);
    expect((await analyze(await burnt(0))).brightness).toBeGreaterThan(BRIGHT_ABOVE);
    expect((await analyze(await pocket())).contrast).toBeLessThan(UNIFORM_BELOW);
  });

  it("lists every flagged photo under its reasons, counted the same way, never a good one", async () => {
    const { upload, list, review, events, event } = await setup();
    const good = await upload(await scene(0));
    const soft = await upload(await blurred(3));
    const night = await upload(await dark(4));
    const white = await upload(await burnt(5));
    const bag = await upload(await pocket());
    const again = await upload(await sharp(await scene(0)).jpeg({ quality: 60 }).toBuffer());

    const flagged = new Map(list().map((p) => [p.id, p.review!.flags.map((f) => f.reason)]));
    expect(flagged.get(soft.id)).toContain("blurry");
    expect(flagged.get(night.id)).toContain("dark");
    expect(flagged.get(white.id)).toContain("bright");
    expect(flagged.get(bag.id)).toEqual(["pocket"]);
    // The first shot and its copy: one group.
    expect(flagged.get(good.id)).toEqual(["duplicate"]);
    expect(flagged.get(again.id)).toEqual(["duplicate"]);
    const group = list("duplicate").map((p) => p.review!.group!);
    expect(group.every((g) => g.id === good.id && g.size === 2)).toBe(true);
    expect(group.filter((g) => g.best)).toHaveLength(1);

    // The counts say what the list shows, reason by reason.
    const ctx = review.reviewContext(events.getEventById(event.id)!);
    const counts = review.countReview(event.id, ctx);
    expect(counts.review).toBe(list().length);
    for (const reason of ["blurry", "dark", "bright", "pocket", "duplicate", "nudity"] as const) {
      expect(counts.reasons[reason]).toBe(list(reason).length);
      for (const p of list(reason)) expect(p.review!.flags.map((f) => f.reason)).toContain(reason);
    }
    // Every flag carries a confidence between 0.5 and 1.
    for (const p of list()) for (const f of p.review!.flags) expect(f.confidence).toBeGreaterThanOrEqual(0.5);
  });

  it("only flags by default: guests see every photo at once, as before", async () => {
    const { upload } = await setup();
    const soft = await upload(await blurred(1));
    expect(soft.status).toBe("visible");
    expect(soft.held).toBe(false);
    expect(soft.nudityCheck).toBeNull();
  });

  it("sets flagged photos aside when the hosts asked, and Keep shows them", async () => {
    const { upload, review, photos, event, list } = await setup({ blurry: "hold", pocket: "hold", duplicate: "flag" });
    const good = await upload(await scene(0));
    const soft = await upload(await blurred(2));
    const bag = await upload(await pocket());
    // The hosts' own import is never held.
    const imported = await upload(await blurred(4), { trusted: true });
    expect(good.status).toBe("visible");
    expect([soft.status, soft.held]).toEqual(["pending", true]);
    expect([bag.status, bag.held]).toEqual(["pending", true]);
    expect(imported.status).toBe("visible");
    expect(list().find((p) => p.id === soft.id)!.review!.held).toBe(true);

    expect(review.keepPhotos([soft.id], event.id)).toBe(1);
    const kept = photos.getPhoto(soft.id)!;
    expect([kept.status, kept.held]).toEqual(["visible", false]);
    expect(kept.reviewedAt).not.toBeNull();
    expect(list().map((p) => p.id)).not.toContain(soft.id);

    // An approval from the pending tab clears it the same way.
    photos.setPhotoStatus([bag.id], event.id, "visible");
    expect(photos.getPhoto(bag.id)!.held).toBe(false);
    expect(list().map((p) => p.id)).not.toContain(bag.id);
  });

  it("keeps the best photo of each burst and hides the others, never deleting", async () => {
    const { upload, review, photos, events, event, list } = await setup();
    const first = await upload(await scene(0));
    const softCopy = await upload(await sharp(await scene(0)).blur(1.2).jpeg({ quality: 70 }).toBuffer());
    const sharpCopy = await upload(await sharp(await scene(0)).sharpen({ sigma: 2 }).jpeg({ quality: 95 }).toBuffer());
    const other = await upload(await scene(5));
    const groups = list("duplicate");
    expect(groups.map((p) => p.id).sort()).toEqual([first.id, softCopy.id, sharpCopy.id].sort());
    const best = groups.find((p) => p.review!.group!.best)!.id;

    const result = review.keepBest([softCopy.id, other.id], event.id, review.reviewContext(events.getEventById(event.id)!));
    expect(result).toEqual({ kept: 2, hidden: 2 });
    for (const id of [first.id, softCopy.id, sharpCopy.id]) expect(photos.getPhoto(id)!.status).toBe(id === best ? "visible" : "hidden");
    expect(photos.getPhoto(best)!.reviewedAt).not.toBeNull();
    expect(photos.getPhoto(other.id)!.reviewedAt).not.toBeNull();
    expect(list("duplicate")).toEqual([]);
  });

  it("checks nudity in the background with the local model, and lets a clean photo through", async () => {
    const { upload, queue, photos, event } = await setup({ nudity: "hold" });
    const shots = [await upload(await scene(0)), await upload(await scene(5)), await upload(await sharp(await scene(3)).tint("#c8906c").jpeg().toBuffer())];
    for (const shot of shots) expect([shot.status, shot.held, shot.nudityCheck]).toEqual(["pending", true, "queued"]);
    expect(queue.waitingForAnalysis(event.id).nudity).toBe(3);

    const started = performance.now();
    expect(await queue.runNudityQueue()).toBe(3);
    const ms = performance.now() - started;
    for (const shot of shots) {
      const checked = photos.getPhoto(shot.id)!;
      expect(checked.nudityCheck).toBe("done");
      expect(checked.nudity).toBeLessThan(30);
      expect([checked.status, checked.held]).toEqual(["visible", false]);
    }
    expect(queue.waitingForAnalysis(event.id).nudity).toBe(0);
    // The model's first load included: well under a few seconds for three photos.
    expect(ms).toBeLessThan(15_000);
  });

  it("queues existing photos on demand, and does nothing where the server has the check off", async () => {
    const first = await setup({ nudity: "flag" });
    // Sent before the check was turned on.
    first.events.updateEvent(first.event.id, { autoModeration: "{}" });
    const old = await first.upload(await scene(1));
    expect(old.nudityCheck).toBeNull();
    first.events.updateEvent(first.event.id, { autoModeration: JSON.stringify({ nudity: "flag" }) });
    expect(first.queue.uncheckedPhotos(first.event.id)).toBe(1);
    expect(first.queue.queueEventPhotos(first.event.id)).toBe(1);
    expect(await first.queue.runNudityQueue()).toBe(1);
    expect(first.photos.getPhoto(old.id)!.nudityCheck).toBe("done");
    env?.cleanup();

    const off = await setup({ nudity: "hold" }, { NUDITY_DETECTION: "false" });
    const shot = await off.upload(await scene(2));
    expect([shot.status, shot.nudityCheck]).toEqual(["visible", null]);
    expect(off.queue.queueEventPhotos(off.event.id)).toBe(0);
  });
});
