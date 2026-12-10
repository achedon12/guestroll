/**
 * The live games' pure rules: settings, the bingo grid, the leaderboard and the
 * vote's winner. No database here, so the rules are tested on their own (see
 * tests/unit/games.test.ts) and the browser could compute them too.
 */

export const BINGO_SIZES = [3, 4] as const;
export type BingoSize = (typeof BINGO_SIZES)[number];

/** How the hosts pick the photos of a vote. */
export const VOTE_SOURCES = ["favorites", "loved", "manual"] as const;
export type VoteSource = (typeof VOTE_SOURCES)[number];
export const MIN_CANDIDATES = 2;
export const MAX_CANDIDATES = 12;

/** The games of one event, stored as JSON on it (`events.games`). Every game is off until the hosts turn it on. */
export interface GamesSettings {
  /** Challenge leaderboard, per guest and per place, on the wall. */
  leaderboard: boolean;
  /** The leaderboard on the guests' page too. */
  leaderboardGuests: boolean;
  bingo: boolean;
  bingoSize: BingoSize;
  /** The hosts can run a "photo of the night" vote. */
  vote: boolean;
  /** Reset: only photos sent from then on count. Null: since the start. */
  leaderboardSince: number | null;
  bingoSince: number | null;
  /** Mixed into every guest's grid: a reset deals new grids. */
  bingoSeed: string;
}

export const DEFAULT_GAMES: GamesSettings = {
  leaderboard: false,
  leaderboardGuests: false,
  bingo: false,
  bingoSize: 3,
  vote: false,
  leaderboardSince: null,
  bingoSince: null,
  bingoSeed: "",
};

/** Never throws: unknown or missing values fall back to the defaults (every game off). */
export function parseGames(value: unknown): GamesSettings {
  const v = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const bool = (key: "leaderboard" | "leaderboardGuests" | "bingo" | "vote") => (typeof v[key] === "boolean" ? (v[key] as boolean) : DEFAULT_GAMES[key]);
  const time = (key: "leaderboardSince" | "bingoSince") => (typeof v[key] === "number" && Number.isFinite(v[key]) ? (v[key] as number) : null);
  return {
    leaderboard: bool("leaderboard"),
    leaderboardGuests: bool("leaderboardGuests"),
    bingo: bool("bingo"),
    bingoSize: (BINGO_SIZES as readonly unknown[]).includes(v.bingoSize) ? (v.bingoSize as BingoSize) : DEFAULT_GAMES.bingoSize,
    vote: bool("vote"),
    leaderboardSince: time("leaderboardSince"),
    bingoSince: time("bingoSince"),
    bingoSeed: typeof v.bingoSeed === "string" && /^[a-z0-9]{0,16}$/.test(v.bingoSeed) ? v.bingoSeed : "",
  };
}

export function readGames(json: string | null | undefined): GamesSettings {
  try {
    return parseGames(json ? JSON.parse(json) : null);
  } catch {
    return DEFAULT_GAMES;
  }
}

/** What the hosts may change from the games tab: the switches and the grid size, never the reset marks. */
export function applyGamesChange(current: GamesSettings, change: unknown): GamesSettings | null {
  if (typeof change !== "object" || change === null) return null;
  const c = change as Record<string, unknown>;
  const next = { ...current };
  for (const key of ["leaderboard", "leaderboardGuests", "bingo", "vote"] as const) {
    if (c[key] === undefined) continue;
    if (typeof c[key] !== "boolean") return null;
    next[key] = c[key] as boolean;
  }
  if (c.bingoSize !== undefined) {
    if (!(BINGO_SIZES as readonly unknown[]).includes(c.bingoSize)) return null;
    next.bingoSize = c.bingoSize as BingoSize;
  }
  return next;
}

// ---- Bingo ----

/** 32-bit FNV-1a: a stable number from a string, the same on the server and in tests. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32: a small seeded generator, enough to shuffle a grid. */
function generator(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A guest's grid: `size`² of the event's challenges, row by row, shuffled for
 * this guest (two tables don't all chase the same line) and the same on every
 * visit. Null when the event has too few challenges to fill one.
 */
export function bingoGrid(challengeIds: readonly string[], size: BingoSize, guestId: string, seed = ""): string[] | null {
  const cells = size * size;
  const ids = [...new Set(challengeIds)];
  if (ids.length < cells) return null;
  const random = generator(hash(`${seed}:${guestId}`));
  // Fisher-Yates, then the first `cells`.
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [ids[i], ids[j]] = [ids[j], ids[i]];
  }
  return ids.slice(0, cells);
}

/** Every line of a grid as cell indexes: the rows, the columns and the two diagonals. */
export function bingoLines(size: number): number[][] {
  const range = Array.from({ length: size }, (_, i) => i);
  return [
    ...range.map((r) => range.map((c) => r * size + c)),
    ...range.map((c) => range.map((r) => r * size + c)),
    range.map((i) => i * size + i),
    range.map((i) => i * size + (size - 1 - i)),
  ];
}

/** The lines the guest completed: every cell's challenge answered by a published photo. */
export function completedLines(grid: readonly string[], done: ReadonlySet<string>): number[][] {
  const size = Math.round(Math.sqrt(grid.length));
  if (size * size !== grid.length || size === 0) return [];
  return bingoLines(size).filter((line) => line.every((i) => done.has(grid[i])));
}

export const hasBingo = (grid: readonly string[], done: ReadonlySet<string>): boolean => completedLines(grid, done).length > 0;

// ---- Leaderboard ----

/** One published photo answering a challenge (the query's row). */
export interface ChallengeHit {
  guestId: string;
  /** The name the guest gave, null without one. */
  guestName: string | null;
  challengeId: string;
  spotId: string | null;
  createdAt: number;
}

export interface Ranked {
  /** Guest id or place id: for keys, never shown. */
  key: string;
  label: string;
  /** Challenges answered (per place: by each of its guests, added up). */
  score: number;
  /** 1 for the first; ties share a rank. */
  rank: number;
}

/**
 * Sorts by score, then by who got there first (the moment the last point was
 * scored): a tie on points goes to the quicker one. Equal on both, they share
 * the rank.
 */
function rank(entries: { key: string; label: string; score: number; reachedAt: number }[], limit: number): Ranked[] {
  const sorted = entries.filter((e) => e.score > 0).sort((a, b) => b.score - a.score || a.reachedAt - b.reachedAt || a.label.localeCompare(b.label));
  const out: Ranked[] = [];
  for (const [i, e] of sorted.entries()) {
    const previous = sorted[i - 1];
    const tied = previous && previous.score === e.score && previous.reachedAt === e.reachedAt;
    out.push({ key: e.key, label: e.label, score: e.score, rank: tied ? out[i - 1].rank : i + 1 });
  }
  return out.slice(0, limit);
}

/**
 * Guests by challenges answered: each challenge counts once per guest, however
 * many photos answer it, so sending ten of the same proves nothing. Guests who
 * gave no name are left out: the board shows names, and an anonymous line says
 * nothing to the room (their photos still count for their table). The name is
 * the guest's latest one. `known`: the event's challenges now; a removed one
 * stops counting.
 */
export function rankGuests(hits: readonly ChallengeHit[], known: ReadonlySet<string>, limit = 10): Ranked[] {
  const guests = new Map<string, { name: string | null; nameAt: number; firsts: Map<string, number> }>();
  for (const hit of hits) {
    if (!known.has(hit.challengeId)) continue;
    const g = guests.get(hit.guestId) ?? { name: null, nameAt: -Infinity, firsts: new Map() };
    if (hit.guestName && hit.createdAt >= g.nameAt) {
      g.name = hit.guestName;
      g.nameAt = hit.createdAt;
    }
    const first = g.firsts.get(hit.challengeId);
    if (first === undefined || hit.createdAt < first) g.firsts.set(hit.challengeId, hit.createdAt);
    guests.set(hit.guestId, g);
  }
  return rank(
    [...guests.entries()]
      .filter(([, g]) => g.name !== null)
      .map(([key, g]) => ({ key, label: g.name!, score: g.firsts.size, reachedAt: Math.max(...g.firsts.values()) })),
    limit,
  );
}

/** One guest's own score (named or not), for their page: challenges answered. */
export function guestScore(hits: readonly ChallengeHit[], known: ReadonlySet<string>, guestId: string): number {
  return new Set(hits.filter((h) => h.guestId === guestId && known.has(h.challengeId)).map((h) => h.challengeId)).size;
}

/**
 * Places by challenges answered from them: each guest and challenge counts
 * once per place, so a table of eight beats a table of two by playing, not by
 * repeating. Photos sent from no place don't count; neither do places deleted
 * since (`labels` holds the event's places now).
 */
export function rankPlaces(hits: readonly ChallengeHit[], known: ReadonlySet<string>, labels: ReadonlyMap<string, string>, limit = 10): Ranked[] {
  const places = new Map<string, Map<string, number>>();
  for (const hit of hits) {
    if (!hit.spotId || !labels.has(hit.spotId) || !known.has(hit.challengeId)) continue;
    const pairs = places.get(hit.spotId) ?? new Map<string, number>();
    const pair = `${hit.guestId}:${hit.challengeId}`;
    const first = pairs.get(pair);
    if (first === undefined || hit.createdAt < first) pairs.set(pair, hit.createdAt);
    places.set(hit.spotId, pairs);
  }
  return rank(
    [...places.entries()].map(([key, pairs]) => ({ key, label: labels.get(key)!, score: pairs.size, reachedAt: Math.max(...pairs.values()) })),
    limit,
  );
}

// ---- Vote ----

/** A guest session newer than the vote may still vote once it is this old and has sent a photo. */
export const LATE_VOTER_MS = 10 * 60_000;

/**
 * Who may vote: a guest session that already existed when the vote opened
 * (a cookie from before sessions were dated did too). A guest arriving later
 * votes once their session is `LATE_VOTER_MS` old and has sent a photo to
 * the event. A script that throws its cookie away for a fresh one then has
 * to wait ten minutes and get a real image accepted per ballot, under the
 * upload limits, instead of voting at once, again and again.
 */
export function voteEligibility(session: { since?: number }, voteOpenedAt: number, sentPhotos: number, now = Date.now()): boolean {
  if (session.since === undefined || session.since < voteOpenedAt) return true;
  return now - session.since >= LATE_VOTER_MS && sentPhotos > 0;
}

export interface Tally {
  photoId: string;
  position: number;
  votes: number;
}

/**
 * The most voted photo, null without a single vote. A tie goes to the photo
 * the hosts listed first: the hosts' order is the only fair one the room can see.
 */
export function voteWinner(tallies: readonly Tally[]): string | null {
  const best = [...tallies].sort((a, b) => b.votes - a.votes || a.position - b.position)[0];
  return best && best.votes > 0 ? best.photoId : null;
}
