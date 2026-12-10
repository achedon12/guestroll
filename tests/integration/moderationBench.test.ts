import sharp from "sharp";
import { afterAll, describe, expect, it } from "vitest";
import { freshEnv } from "../helpers/env";

/**
 * Time and memory of the automatic checks on a whole event. Off by default
 * (minutes, not seconds): `MODERATION_BENCH=1 npx vitest run tests/integration/moderationBench.test.ts`.
 * `MODERATION_BENCH_PHOTOS` sets the count (500).
 */
const COUNT = Number(process.env.MODERATION_BENCH_PHOTOS ?? 500);

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
afterAll(async () => {
  (await import("@/lib/moderation/nudity")).stopNudityCheck();
  env?.cleanup();
});

/** A 1600 × 1200 photo-like image: random shapes over a gradient, every tenth a burst of the one before. */
function photo(i: number): Promise<Buffer> {
  const seed = i - (i % 10 === 9 ? 1 : 0);
  let x = seed * 9301 + 49297;
  const rnd = () => ((x = (x * 9301 + 49297) % 233280) / 233280);
  const shapes = Array.from({ length: 14 }, () => `<circle cx="${rnd() * 1600}" cy="${rnd() * 1200}" r="${40 + rnd() * 260}" fill="hsl(${rnd() * 360},${30 + rnd() * 50}%,${20 + rnd() * 60}%)"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200"><defs><linearGradient id="g"><stop offset="0" stop-color="#${(seed * 997).toString(16).padStart(6, "0").slice(-6)}"/><stop offset="1" stop-color="#e8dcc8"/></linearGradient></defs><rect width="1600" height="1200" fill="url(#g)"/>${shapes}</svg>`;
  const image = sharp(Buffer.from(svg));
  return (i % 7 === 3 ? image.blur(5) : image).jpeg({ quality: 85 }).toBuffer();
}

describe.runIf(process.env.MODERATION_BENCH === "1")("automatic checks on a big event", () => {
  it(`analyses ${COUNT} photos`, { timeout: 30 * 60_000 }, async () => {
    env = await freshEnv({ SCHEDULER_INTERVAL_SECONDS: "0" });
    const events = await import("@/lib/events");
    const photos = await import("@/lib/photos");
    const { analyze } = await import("@/lib/images/analysis");
    const { writePhotoFiles } = await import("@/lib/storage/files");
    const review = await import("@/lib/moderation/review");
    const queue = await import("@/lib/moderation/queue");
    const event = events.createEvent({ name: "Bench", autoModeration: JSON.stringify({ nudity: "flag" }) });

    let peak = process.memoryUsage().rss;
    const sampler = setInterval(() => (peak = Math.max(peak, process.memoryUsage().rss)), 50);
    const before = process.memoryUsage().rss;

    // 1. The checks run at upload (sharpness, exposure, hash): measured alone, on the 1600 px copy.
    let analyseMs = 0;
    const display = (input: Buffer) => sharp(input).resize(1600, 1600, { fit: "inside" }).webp({ quality: 82 }).toBuffer();
    for (let i = 0; i < COUNT; i++) {
      const input = await photo(i);
      const started = performance.now();
      const analysis = await analyze(input);
      analyseMs += performance.now() - started;
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
      const file = await display(input);
      await writePhotoFiles(event.id, id, { original: file, display: file, thumb: file });
      photos.insertPhoto({ id, eventId: event.id, guestId: `g${i % 40}`, guestName: null, width: 1600, height: 1200, bytes: file.length, status: "visible", analysis, moderate: events.getEventById(event.id)! });
    }
    const afterUpload = process.memoryUsage().rss;

    // 2. The nudity queue, drained in the background as on a server.
    const queued = queue.waitingForAnalysis(event.id).nudity;
    const started = performance.now();
    const checked = await queue.runNudityQueue();
    const nudityMs = performance.now() - started;
    const peakNudity = peak;

    // 3. "To review": the counts and one page with its groups.
    const e = events.getEventById(event.id)!;
    const t0 = performance.now();
    const ctx = review.reviewContext(e);
    const counts = review.countReview(event.id, ctx);
    const rows = photos.listPhotos(e, "album", { review: review.reviewFilter(ctx), limit: 100 });
    review.withReview(rows.map((p) => photos.toPhotoDto(p, { admin: { all: true } })), rows, ctx);
    const listMs = performance.now() - t0;
    clearInterval(sampler);

    const mb = (n: number) => Math.round(n / 1024 / 1024);
    const report = {
      photos: COUNT,
      analyseAtUpload: { totalMs: Math.round(analyseMs), perPhotoMs: +(analyseMs / COUNT).toFixed(1) },
      nudity: { queued, checked, totalMs: Math.round(nudityMs), perPhotoMs: +(nudityMs / checked).toFixed(1) },
      toReview: { listAndCountMs: Math.round(listMs), counts },
      memoryMb: { start: mb(before), afterUploads: mb(afterUpload), peakDuringNudity: mb(peakNudity), modelExtraPeak: mb(peakNudity - afterUpload) },
    };
    console.log(JSON.stringify(report, null, 2));
    expect(checked).toBe(COUNT);
    expect(counts.reasons.duplicate).toBeGreaterThan(0);
  });
});
