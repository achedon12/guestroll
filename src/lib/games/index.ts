import "server-only";
import { createHmac } from "node:crypto";
import { and, asc, count, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { sessionSecret } from "@/lib/auth/secret";
import { readChallenges } from "@/lib/challenges";
import { getDb } from "@/lib/db/client";
import { events, gameBingos, gameVoteBallots, gameVotePhotos, gameVotes, photoReactions, photos, spots, type EventRow } from "@/lib/db/schema";
import { newId, randomToken } from "@/lib/security/ids";
import {
  bingoGrid,
  completedLines,
  guestScore,
  MAX_CANDIDATES,
  MIN_CANDIDATES,
  rankGuests,
  rankPlaces,
  readGames,
  voteEligibility,
  voteWinner,
  type BingoSize,
  type ChallengeHit,
  type GamesSettings,
  type Ranked,
  type VoteSource,
} from "./rules";

export type GameEvent = Pick<EventRow, "id" | "games" | "challenges">;

export function gamesOf(event: Pick<EventRow, "games">): GamesSettings {
  return readGames(event.games);
}

export function saveGames(eventId: string, settings: GamesSettings): void {
  getDb().update(events).set({ games: JSON.stringify(settings) }).where(eq(events.id, eventId)).run();
}

/** Enough challenges to deal a grid of the chosen size. */
export function bingoReady(event: Pick<EventRow, "challenges">, size: BingoSize): boolean {
  return readChallenges(event.challenges).length >= size * size;
}

/** Whether the guest page has a games card to load: a game on that guests can see. */
export function guestGames(event: GameEvent): { bingo: boolean; leaderboard: boolean; vote: boolean } {
  const s = gamesOf(event);
  return { bingo: s.bingo && bingoReady(event, s.bingoSize), leaderboard: s.leaderboard && s.leaderboardGuests, vote: s.vote };
}

// ---- Challenges answered: what the leaderboard and the bingo count ----

/**
 * Published photos (and videos) answering a challenge, since `since`. Pending
 * and hidden ones never count: the games follow the hosts' moderation, and a
 * photo hidden later takes its points back.
 */
function challengeHits(eventId: string, since: number | null, guestId?: string): ChallengeHit[] {
  return getDb()
    .select({ guestId: photos.guestId, guestName: photos.guestName, challengeId: sql<string>`${photos.challengeId}`, spotId: photos.spotId, createdAt: photos.createdAt })
    .from(photos)
    .where(
      and(
        eq(photos.eventId, eventId),
        eq(photos.status, "visible"),
        isNotNull(photos.challengeId),
        since === null ? undefined : gte(photos.createdAt, since),
        guestId === undefined ? undefined : eq(photos.guestId, guestId),
      ),
    )
    .all();
}

const knownChallenges = (event: Pick<EventRow, "challenges">) => new Set(readChallenges(event.challenges).map((c) => c.id));

function placeLabels(eventId: string): Map<string, string> {
  return new Map(
    getDb()
      .select({ id: spots.id, label: spots.label })
      .from(spots)
      .where(eq(spots.eventId, eventId))
      .all()
      .map((s) => [s.id, s.label]),
  );
}

export interface Leaderboard {
  guests: Ranked[];
  places: Ranked[];
}

export function leaderboard(event: GameEvent, limit = 10): Leaderboard {
  const s = gamesOf(event);
  const hits = challengeHits(event.id, s.leaderboardSince);
  const known = knownChallenges(event);
  return { guests: rankGuests(hits, known, limit), places: rankPlaces(hits, known, placeLabels(event.id), limit) };
}

// ---- Bingo ----

export interface BingoCell {
  label: string;
  /** `done`: a published photo answers it. `pending`: one waits for the hosts. */
  state: "done" | "pending" | "empty";
}

export interface GuestBingo {
  size: BingoSize;
  cells: BingoCell[];
  /** Completed lines, as cell indexes. */
  lines: number[][];
}

/** One guest's grid and how far they got. Null when the game is off or the event lacks challenges. */
export function guestBingo(event: GameEvent, guestId: string): GuestBingo | null {
  const s = gamesOf(event);
  if (!s.bingo) return null;
  const challenges = readChallenges(event.challenges);
  const grid = bingoGrid(
    challenges.map((c) => c.id),
    s.bingoSize,
    guestId,
    s.bingoSeed,
  );
  if (!grid) return null;
  const labels = new Map(challenges.map((c) => [c.id, c.label]));
  const done = new Set(challengeHits(event.id, s.bingoSince, guestId).map((h) => h.challengeId));
  const waiting = new Set(
    getDb()
      .select({ challengeId: photos.challengeId })
      .from(photos)
      .where(and(eq(photos.eventId, event.id), eq(photos.guestId, guestId), eq(photos.status, "pending"), isNotNull(photos.challengeId), s.bingoSince === null ? undefined : gte(photos.createdAt, s.bingoSince)))
      .all()
      .map((r) => r.challengeId),
  );
  return {
    size: s.bingoSize,
    cells: grid.map((id) => ({ label: labels.get(id) ?? "", state: done.has(id) ? "done" : waiting.has(id) ? "pending" : "empty" })),
    lines: completedLines(grid, done),
  };
}

export interface BingoNotice {
  /** Stable and opaque (a keyed hash of the guest): tells two bingos apart, says nothing of who. */
  id: string;
  /** The guest's latest name, null without one: the wall then says "a guest". */
  name: string | null;
  at: number;
}

/** Each guest's latest name among their published photos. */
function latestNames(eventId: string, guestIds: string[]): Map<string, string> {
  if (guestIds.length === 0) return new Map();
  const rows = getDb()
    .select({ guestId: photos.guestId, guestName: photos.guestName, createdAt: photos.createdAt })
    .from(photos)
    .where(and(eq(photos.eventId, eventId), eq(photos.status, "visible"), isNotNull(photos.guestName), inArray(photos.guestId, guestIds)))
    .orderBy(asc(photos.createdAt))
    .all();
  return new Map(rows.map((r) => [r.guestId, r.guestName!]));
}

/**
 * The guests who have a bingo now, newest first. A bingo is recorded the first
 * time it is seen (here, by the wall or the games tab polling), which is when
 * the wall announces it; one that no longer holds (a photo hidden since) is
 * left out, and comes back with its first date if it holds again.
 */
export function syncBingos(event: GameEvent): BingoNotice[] {
  const s = gamesOf(event);
  if (!s.bingo) return [];
  const ids = readChallenges(event.challenges).map((c) => c.id);
  if (ids.length < s.bingoSize * s.bingoSize) return [];
  const done = new Map<string, Set<string>>();
  for (const hit of challengeHits(event.id, s.bingoSince)) {
    const set = done.get(hit.guestId) ?? new Set<string>();
    set.add(hit.challengeId);
    done.set(hit.guestId, set);
  }
  const winners = [...done.entries()]
    .filter(([guestId, answered]) => answered.size >= s.bingoSize && completedLines(bingoGrid(ids, s.bingoSize, guestId, s.bingoSeed)!, answered).length > 0)
    .map(([guestId]) => guestId);
  if (winners.length === 0) return [];
  const db = getDb();
  db.insert(gameBingos)
    .values(winners.map((guestId) => ({ eventId: event.id, guestId })))
    .onConflictDoNothing()
    .run();
  const names = latestNames(event.id, winners);
  return db
    .select({ guestId: gameBingos.guestId, at: gameBingos.createdAt })
    .from(gameBingos)
    .where(and(eq(gameBingos.eventId, event.id), inArray(gameBingos.guestId, winners)))
    .orderBy(desc(gameBingos.createdAt))
    .all()
    .map((r) => ({ id: createHmac("sha256", sessionSecret()).update(`bingo:${event.id}:${r.guestId}`).digest("base64url").slice(0, 16), name: names.get(r.guestId) ?? null, at: r.at }));
}

// ---- Vote ----

export class VoteError extends Error {
  constructor(readonly reason: "vote_open" | "not_enough" | "invalid_photos" | "no_vote") {
    super(reason);
  }
}

type VoteRow = typeof gameVotes.$inferSelect;

/** The event's latest vote, open or closed; null before the first one (or after a reset). */
export function currentVote(eventId: string): VoteRow | undefined {
  return getDb().select().from(gameVotes).where(eq(gameVotes.eventId, eventId)).orderBy(desc(gameVotes.createdAt), desc(gameVotes.id)).limit(1).get();
}

export interface VoteTally {
  photoId: string;
  votes: number;
  guestName: string | null;
}

/**
 * The vote's photos still published, in the hosts' order, with their votes. A
 * photo hidden since the start leaves the vote (and comes back if approved again).
 */
export function voteTallies(voteId: string): (VoteTally & { position: number })[] {
  return getDb()
    .select({ photoId: gameVotePhotos.photoId, votes: gameVotePhotos.votes, position: gameVotePhotos.position, guestName: photos.guestName })
    .from(gameVotePhotos)
    .innerJoin(photos, eq(photos.id, gameVotePhotos.photoId))
    .where(and(eq(gameVotePhotos.voteId, voteId), eq(photos.status, "visible")))
    .orderBy(asc(gameVotePhotos.position))
    .all();
}

const isPhoto = isNull(photos.mediaType);

/**
 * The candidates for a new vote: the hosts' favorites (newest first), their
 * most loved photos (most hearts first), or the ones they picked, in their
 * order. Published photos only, never videos (the vote shows stills); between
 * `MIN_CANDIDATES` and `MAX_CANDIDATES`.
 */
export function pickCandidates(eventId: string, source: VoteSource, options: { count?: number; photoIds?: unknown } = {}): string[] {
  const limit = Math.min(Math.max(Math.floor(options.count ?? 6), MIN_CANDIDATES), MAX_CANDIDATES);
  const db = getDb();
  const published = and(eq(photos.eventId, eventId), eq(photos.status, "visible"), isPhoto);
  if (source === "favorites") {
    return db.select({ id: photos.id }).from(photos).where(and(published, eq(photos.favorite, true))).orderBy(desc(photos.createdAt), desc(photos.id)).limit(limit).all().map((r) => r.id);
  }
  if (source === "loved") {
    return db
      .select({ id: photos.id })
      .from(photoReactions)
      .innerJoin(photos, eq(photos.id, photoReactions.photoId))
      .where(published)
      .groupBy(photos.id)
      .orderBy(desc(count()), desc(photos.createdAt), desc(photos.id))
      .limit(limit)
      .all()
      .map((r) => r.id);
  }
  const wanted = options.photoIds;
  if (!Array.isArray(wanted) || wanted.length > MAX_CANDIDATES || !wanted.every((id) => typeof id === "string")) throw new VoteError("invalid_photos");
  const unique = [...new Set(wanted as string[])];
  if (unique.length === 0) return [];
  const found = new Set(db.select({ id: photos.id }).from(photos).where(and(published, inArray(photos.id, unique))).all().map((r) => r.id));
  if (found.size !== unique.length) throw new VoteError("invalid_photos");
  return unique;
}

/** Starts a vote on these photos. One at a time: an open vote must be closed first. */
export function startVote(eventId: string, source: VoteSource, photoIds: string[]): VoteRow {
  if (photoIds.length < MIN_CANDIDATES) throw new VoteError("not_enough");
  const db = getDb();
  return db.transaction(() => {
    if (currentVote(eventId)?.status === "open") throw new VoteError("vote_open");
    const vote = db.insert(gameVotes).values({ id: newId(), eventId, source, createdAt: Date.now() }).returning().get();
    db.insert(gameVotePhotos)
      .values(photoIds.map((photoId, position) => ({ voteId: vote.id, photoId, position })))
      .run();
    return vote;
  });
}

/** Closes the open vote and keeps its winner (null without any vote). */
export function closeVote(eventId: string): VoteRow {
  const db = getDb();
  return db.transaction(() => {
    const vote = currentVote(eventId);
    if (!vote || vote.status !== "open") throw new VoteError("no_vote");
    const winner = voteWinner(voteTallies(vote.id));
    return db.update(gameVotes).set({ status: "closed", closedAt: Date.now(), winnerPhotoId: winner }).where(eq(gameVotes.id, vote.id)).returning().get();
  });
}

/**
 * The ballot's key: a keyed hash of the vote and the guest session. The same
 * session always gives the same key (one ballot each), and without the
 * instance's secret nobody can tell whose key it is. It never sits next to the
 * photo chosen.
 */
export function voterKey(voteId: string, guestId: string): string {
  return createHmac("sha256", sessionSecret()).update(`vote:${voteId}:${guestId}`).digest("base64url");
}

export function hasVoted(voteId: string, guestId: string): boolean {
  return getDb().select({ n: count() }).from(gameVoteBallots).where(and(eq(gameVoteBallots.voteId, voteId), eq(gameVoteBallots.voterKey, voterKey(voteId, guestId)))).get()!.n > 0;
}

/** Whether this guest session may vote in the event's open vote (see `voteEligibility`). True when no vote is open: `castBallot` answers that. */
export function canVote(eventId: string, guestId: string, session: { since?: number }): boolean {
  const vote = currentVote(eventId);
  if (!vote || vote.status !== "open") return true;
  if (voteEligibility(session, vote.createdAt, 0)) return true;
  const sent = getDb().select({ n: count() }).from(photos).where(and(eq(photos.eventId, eventId), eq(photos.guestId, guestId))).get()!.n;
  return voteEligibility(session, vote.createdAt, sent);
}

export type BallotResult = "ok" | "already_voted" | "vote_closed" | "not_found";

/**
 * One ballot per guest session and vote, on one of its published photos. The
 * ballot row and the tally change in one transaction: a second ballot, even
 * sent at the same moment, hits the primary key and adds nothing.
 */
export function castBallot(eventId: string, guestId: string, photoId: string): BallotResult {
  const db = getDb();
  return db.transaction(() => {
    const vote = currentVote(eventId);
    if (!vote || vote.status !== "open") return "vote_closed";
    if (!voteTallies(vote.id).some((t) => t.photoId === photoId)) return "not_found";
    const added = db.insert(gameVoteBallots).values({ voteId: vote.id, voterKey: voterKey(vote.id, guestId) }).onConflictDoNothing().run().changes;
    if (added === 0) return "already_voted";
    db.update(gameVotePhotos)
      .set({ votes: sql`${gameVotePhotos.votes} + 1` })
      .where(and(eq(gameVotePhotos.voteId, vote.id), eq(gameVotePhotos.photoId, photoId)))
      .run();
    return "ok";
  });
}

/**
 * Whether guests may see this photo for the vote (see `canViewPhoto`): one of
 * the open vote's photos, or the closed vote's winner, while the game is on.
 * The caller checks it is published.
 */
export function isVotePhoto(event: Pick<EventRow, "id" | "games">, photoId: string): boolean {
  if (!gamesOf(event).vote) return false;
  const vote = currentVote(event.id);
  if (!vote) return false;
  if (vote.status === "closed") return vote.winnerPhotoId === photoId;
  return getDb().select({ n: count() }).from(gameVotePhotos).where(and(eq(gameVotePhotos.voteId, vote.id), eq(gameVotePhotos.photoId, photoId))).get()!.n > 0;
}

// ---- Resets ----

export type GameName = "leaderboard" | "bingo" | "vote";

/**
 * Starts a game over. The leaderboard and the bingo count only photos sent
 * from now on (the photos stay, they just stop counting), and the bingo deals
 * new grids; the vote forgets every vote, its results and its winner.
 */
export function resetGame(event: Pick<EventRow, "id" | "games">, game: GameName, now = Date.now()): GamesSettings {
  const settings = gamesOf(event);
  const db = getDb();
  return db.transaction(() => {
    if (game === "vote") {
      db.delete(gameVotes).where(eq(gameVotes.eventId, event.id)).run();
      return settings;
    }
    const next = game === "leaderboard" ? { ...settings, leaderboardSince: now } : { ...settings, bingoSince: now, bingoSeed: randomToken(8) };
    if (game === "bingo") db.delete(gameBingos).where(eq(gameBingos.eventId, event.id)).run();
    saveGames(event.id, next);
    return next;
  });
}

// ---- What each screen gets ----

/** A ranked line as shown: no guest or place id leaves the server. */
export interface RankedLine {
  label: string;
  score: number;
  rank: number;
  /** Guests only: this line is theirs. */
  you?: boolean;
}

const line = (r: Ranked, guestId?: string): RankedLine => ({ label: r.label, score: r.score, rank: r.rank, ...(guestId !== undefined && r.key === guestId ? { you: true } : {}) });

export interface AdminVote {
  status: "open" | "closed";
  source: VoteSource;
  createdAt: number;
  closedAt: number | null;
  /** Ballots counted on the photos still in the vote. */
  total: number;
  candidates: VoteTally[];
  winner: string | null;
}

/** Everything the games tab and the wall show: the hosts' view. */
export interface GamesState {
  settings: GamesSettings;
  challenges: number;
  bingoReady: boolean;
  leaderboard: { guests: RankedLine[]; places: RankedLine[] } | null;
  bingos: BingoNotice[] | null;
  vote: AdminVote | null;
}

export function gamesState(event: GameEvent & Pick<EventRow, "challenges">): GamesState {
  const settings = gamesOf(event);
  const board = settings.leaderboard ? leaderboard(event) : null;
  const vote = settings.vote ? currentVote(event.id) : undefined;
  const tallies = vote ? voteTallies(vote.id) : [];
  return {
    settings,
    challenges: readChallenges(event.challenges).length,
    bingoReady: bingoReady(event, settings.bingoSize),
    leaderboard: board && { guests: board.guests.map((r) => line(r)), places: board.places.map((r) => line(r)) },
    bingos: settings.bingo ? syncBingos(event) : null,
    vote: vote
      ? {
          status: vote.status,
          source: vote.source,
          createdAt: vote.createdAt,
          closedAt: vote.closedAt,
          total: tallies.reduce((n, t) => n + t.votes, 0),
          candidates: tallies.map(({ photoId, votes, guestName }) => ({ photoId, votes, guestName })),
          // A winner hidden since is no longer shown.
          winner: vote.winnerPhotoId && tallies.some((t) => t.photoId === vote.winnerPhotoId) ? vote.winnerPhotoId : null,
        }
      : null,
  };
}

/** The guest's view: their grid, the board if the hosts show it, the vote without anyone's results. */
export interface GuestGamesState {
  leaderboard: { guests: RankedLine[]; places: RankedLine[]; score: number } | null;
  bingo: GuestBingo | null;
  vote: { id: string; status: "open"; candidates: string[]; voted: boolean } | { id: string; status: "closed"; winner: string } | null;
}

export function guestGamesState(event: GameEvent, guestId: string): GuestGamesState {
  const settings = gamesOf(event);
  let board: GuestGamesState["leaderboard"] = null;
  if (settings.leaderboard && settings.leaderboardGuests) {
    const hits = challengeHits(event.id, settings.leaderboardSince);
    const known = knownChallenges(event);
    board = {
      guests: rankGuests(hits, known, 5).map((r) => line(r, guestId)),
      places: rankPlaces(hits, known, placeLabels(event.id), 5).map((r) => line(r)),
      score: guestScore(hits, known, guestId),
    };
  }
  let vote: GuestGamesState["vote"] = null;
  const current = settings.vote ? currentVote(event.id) : undefined;
  if (current) {
    const tallies = voteTallies(current.id);
    if (current.status === "open") vote = { id: current.id, status: "open", candidates: tallies.map((t) => t.photoId), voted: hasVoted(current.id, guestId) };
    else if (current.winnerPhotoId && tallies.some((t) => t.photoId === current.winnerPhotoId)) vote = { id: current.id, status: "closed", winner: current.winnerPhotoId };
  }
  return { leaderboard: board, bingo: guestBingo(event, guestId), vote };
}
