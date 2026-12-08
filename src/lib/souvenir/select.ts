/**
 * The souvenir album's proposal: a "best of" picked from the event's visible
 * photos. Pure and deterministic (no clock, no randomness): the same photos,
 * hearts and favorites always give the same selection, in the same order.
 *
 * 1. Each photo gets a score: the hosts' favorite first (it outweighs
 *    everything else put together), then the guests' hearts, then sharpness
 *    (its rank among the event's photos), minus a penalty when it's blurry.
 * 2. A burst or the same shot twice (`duplicateOf`, from lib/images/analysis.ts)
 *    keeps its best photo only.
 * 3. Photos are then taken one by one, best first, each pick lowering the
 *    score of the photos of the same guest, the same place and the same
 *    moment, with a cap per guest and per place: the album tells the whole
 *    party, not thirty shots of one table. The caps are lifted only when the
 *    event has too few photos left to fill the album otherwise.
 * 4. The selection reads in the order the photos were taken.
 */

/** Bounds of the album's size, and the size of a new event's (see `events.souvenirSize`). */
export const SOUVENIR_SIZE = { min: 10, max: 100, default: 40 } as const;

/** What the score adds up. A favorite outweighs the rest together (4 + 2 < 10 - 3 - 0.5). */
export const WEIGHTS = {
  favorite: 10,
  /** For the most loved photo of the event; others by log of their count. */
  hearts: 4,
  /** For the sharpest photo of the event; others by rank. Unanalysed photos get half. */
  quality: 2,
  /** Below the event's blur threshold. */
  blurry: -3,
  /** A clip, when videos are allowed: it plays, but a still reads better in an album. */
  video: -0.5,
} as const;

/** What each photo already picked takes off the others' score. */
export const DIVERSITY = { guest: 0.6, place: 0.4, moment: 0.5 } as const;

export interface Candidate {
  id: string;
  guestId: string;
  spotId: string | null;
  createdAt: number;
  status: "visible" | "pending" | "hidden";
  favorite: boolean;
  /** Guests' hearts on it. */
  hearts: number;
  /** Variance of the Laplacian (lib/images/analysis.ts), null until analysed. */
  sharpness: number | null;
  /** The event's earliest photo this one repeats, null for none. */
  duplicateOf: string | null;
  video: boolean;
}

export interface SelectOptions {
  /** How many photos to propose, at most. */
  size: number;
  /** The event's blur threshold (`eventBlurThreshold`); without it, nothing counts as blurry. */
  blurryBelow?: number;
  /** Take videos too. */
  videos?: boolean;
  /** Ids never to propose: the ones the hosts removed or already placed themselves. */
  exclude?: ReadonlySet<string>;
}

/** Clamps a size typed by the hosts into the bounds. */
export function souvenirSize(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : SOUVENIR_SIZE.default;
  return Math.min(Math.max(n, SOUVENIR_SIZE.min), SOUVENIR_SIZE.max);
}

/** Photos first by score, then the earliest, then by id: a total order, so ties never depend on the input order. */
function better(a: { score: number; c: Candidate }, b: { score: number; c: Candidate }): number {
  return b.score - a.score || a.c.createdAt - b.c.createdAt || (a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0);
}

/** Each eligible photo's score (see WEIGHTS), by id. */
export function scorePhotos(candidates: readonly Candidate[], blurryBelow?: number): Map<string, number> {
  const maxHearts = Math.max(0, ...candidates.map((c) => c.hearts));
  // Sharpness as a rank: scores from a dim party and a sunny garden compare the same way.
  const analysed = candidates.filter((c) => c.sharpness !== null).sort((a, b) => a.sharpness! - b.sharpness! || (a.id < b.id ? -1 : 1));
  const rank = new Map(analysed.map((c, i) => [c.id, analysed.length > 1 ? i / (analysed.length - 1) : 1]));
  const scores = new Map<string, number>();
  for (const c of candidates) {
    let score = 0;
    if (c.favorite) score += WEIGHTS.favorite;
    if (maxHearts > 0 && c.hearts > 0) score += (WEIGHTS.hearts * Math.log1p(c.hearts)) / Math.log1p(maxHearts);
    score += WEIGHTS.quality * (rank.get(c.id) ?? 0.5);
    if (blurryBelow !== undefined && c.sharpness !== null && c.sharpness < blurryBelow) score += WEIGHTS.blurry;
    if (c.video) score += WEIGHTS.video;
    scores.set(c.id, score);
  }
  return scores;
}

/** The ids of the proposed photos, in the order they were taken. */
export function selectSouvenir(candidates: readonly Candidate[], options: SelectOptions): string[] {
  const size = Math.max(0, Math.floor(options.size));
  if (size === 0) return [];
  // Never a photo guests can't see: pending and hidden ones stay out, whatever their hearts.
  const pool = candidates.filter((c) => c.status === "visible" && !options.exclude?.has(c.id) && (options.videos || !c.video));
  const scores = scorePhotos(pool, options.blurryBelow);

  // One photo per burst: the best of the series (the first of a series is its own root).
  const best = new Map<string, { score: number; c: Candidate }>();
  for (const c of pool) {
    const entry = { score: scores.get(c.id)!, c };
    const root = c.duplicateOf ?? c.id;
    const held = best.get(root);
    if (!held || better(entry, held) < 0) best.set(root, entry);
  }
  const reps = [...best.values()].sort(better);
  if (reps.length <= size) return chronological(reps.map((r) => r.c));

  const caps = { guest: Math.max(2, Math.ceil(size * 0.25)), place: Math.max(2, Math.ceil(size * 0.34)) };
  const times = reps.map((r) => r.c.createdAt);
  // Two photos closer than an album's share of the party are "the same moment".
  const moment = (Math.max(...times) - Math.min(...times)) / size;

  const picked: Candidate[] = [];
  const byGuest = new Map<string, number>();
  const byPlace = new Map<string, number>();
  const left = new Map(reps.map((r) => [r.c.id, r]));
  for (const capped of [true, false]) {
    while (picked.length < size) {
      let top: { score: number; c: Candidate } | null = null;
      for (const r of left.values()) {
        const guest = byGuest.get(r.c.guestId) ?? 0;
        const place = r.c.spotId ? (byPlace.get(r.c.spotId) ?? 0) : 0;
        if (capped && (guest >= caps.guest || place >= caps.place)) continue;
        const near = moment > 0 ? picked.filter((p) => Math.abs(p.createdAt - r.c.createdAt) < moment).length : 0;
        const entry = { score: r.score - DIVERSITY.guest * guest - DIVERSITY.place * place - DIVERSITY.moment * near, c: r.c };
        if (!top || better(entry, top) < 0) top = entry;
      }
      if (!top) break;
      picked.push(top.c);
      left.delete(top.c.id);
      byGuest.set(top.c.guestId, (byGuest.get(top.c.guestId) ?? 0) + 1);
      if (top.c.spotId) byPlace.set(top.c.spotId, (byPlace.get(top.c.spotId) ?? 0) + 1);
    }
  }
  return chronological(picked);
}

function chronological(list: Candidate[]): string[] {
  return [...list].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((c) => c.id);
}

/**
 * The album once computed again: the pinned photos where the hosts put them
 * (`position`, 0 first; past the end, at the end), the proposal filling the
 * other places in its own order.
 */
export function mergeWithPins(proposal: readonly string[], pinned: readonly { id: string; position: number }[]): string[] {
  const total = proposal.length + pinned.length;
  const slots: (string | null)[] = Array.from({ length: total }, () => null);
  const pins = [...pinned].sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));
  let previous = -1;
  pins.forEach((pin, i) => {
    // In their order: two on one place (the album got shorter) go one after the
    // other, and the last ones always find room before the end.
    const at = Math.min(Math.max(pin.position, previous + 1, 0), total - (pins.length - i));
    slots[at] = pin.id;
    previous = at;
  });
  const rest = proposal.filter((id) => !pinned.some((p) => p.id === id));
  let next = 0;
  return slots.map((slot) => slot ?? rest[next++]).filter((id): id is string => id !== undefined);
}
