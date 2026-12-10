import Database from "better-sqlite3";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { freshEnv } from "../helpers/env";

let env: Awaited<ReturnType<typeof freshEnv>> | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
  vi.doUnmock("@/lib/auth/viewer");
  vi.doUnmock("@/lib/auth/session");
});

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "photos.example.test" }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set() {}, delete() {} }),
}));

const ORIGIN = "https://photos.example.test";
type Status = "visible" | "pending" | "hidden";
type Viewer = { guestId?: string; unlocked: string[]; admin?: { all: true } };

/**
 * The app on a fresh database, with the viewer of each request (what the
 * cookies would hold) under the test's control.
 */
async function app(extraEnv: Record<string, string> = {}) {
  env = await freshEnv({ PUBLIC_URL: ORIGIN, ...extraEnv });
  const who: { viewer: Viewer; booths?: Record<string, string>; since?: number } = { viewer: { unlocked: [] } };
  vi.doMock("@/lib/auth/viewer", () => ({ getViewer: async () => ({ shares: [], ...who.viewer }) }));
  vi.doMock("@/lib/auth/session", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getGuestSession: async () => ({ guestId: who.viewer.guestId, since: who.since, unlocked: who.viewer.unlocked, booths: who.booths, save: async () => {} }),
  }));
  const events = await import("@/lib/events");
  const photos = await import("@/lib/photos");
  const games = await import("@/lib/games");
  const rules = await import("@/lib/games/rules");
  const reactions = await import("@/lib/reactions");
  const spots = await import("@/lib/spots");
  const { getDb } = await import("@/lib/db/client");
  const schema = await import("@/lib/db/schema");
  const { eq } = await import("drizzle-orm");

  let clock = 1_760_000_000_000;
  const challenges = Array.from({ length: 9 }, (_, i) => ({ id: `chal${String(i).padStart(4, "0")}`, label: `Challenge ${i + 1}` }));
  const event = (settings: Partial<import("@/lib/games/rules").GamesSettings> = {}) => {
    const row = events.createEvent({ name: "Party", challenges: JSON.stringify(challenges) });
    games.saveGames(row.id, { ...rules.DEFAULT_GAMES, ...settings });
    return events.getEventById(row.id)!;
  };
  const reload = (id: string) => events.getEventById(id)!;
  const add = (eventId: string, guestId: string, options: { status?: Status; challengeId?: string | null; spotId?: string | null; name?: string | null; video?: boolean } = {}) => {
    const row = photos.insertPhoto({
      id: crypto.randomUUID(),
      eventId,
      guestId,
      guestName: options.name === undefined ? guestId : options.name,
      width: 1,
      height: 1,
      bytes: 1,
      status: options.status ?? "visible",
      challengeId: options.challengeId ?? null,
      spotId: options.spotId ?? null,
      mediaType: options.video ? "video/mp4" : null,
    });
    getDb().update(schema.photos).set({ createdAt: (clock += 1000) }).where(eq(schema.photos.id, row.id)).run();
    return { ...row, createdAt: clock };
  };
  const setStatus = (photoId: string, status: Status) => getDb().update(schema.photos).set({ status }).where(eq(schema.photos.id, photoId)).run();
  const join = (guestId: string, eventId: string) => (who.viewer = { guestId, unlocked: [eventId] });

  const voteRoute = await import("@/app/api/e/[slug]/games/vote/route");
  const joinRoute = await import("@/app/api/e/[slug]/join/route");
  const joinFresh = async (slug: string, headers: Record<string, string> = {}) => {
    who.viewer = { unlocked: [] };
    const res = await joinRoute.POST(new Request(`${ORIGIN}/api/e/${slug}/join`, { method: "POST", headers: { origin: ORIGIN, host: "photos.example.test", ...headers } }), {
      params: Promise.resolve({ slug }),
    });
    return res.status;
  };
  const guestRoute = await import("@/app/api/e/[slug]/guest/route");
  const nameFresh = async (slug: string, headers: Record<string, string> = {}, guestId?: string) => {
    who.viewer = { guestId, unlocked: [] };
    const res = await guestRoute.POST(
      new Request(`${ORIGIN}/api/e/${slug}/guest`, {
        method: "POST",
        headers: { origin: ORIGIN, host: "photos.example.test", "content-type": "application/json", ...headers },
        body: JSON.stringify({ name: "Lou" }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    return res.status;
  };
  const gamesRoute = await import("@/app/api/e/[slug]/games/route");
  const vote = async (slug: string, photoId: unknown, headers: Record<string, string> = {}) => {
    const res = await voteRoute.POST(
      new Request(`${ORIGIN}/api/e/${slug}/games/vote`, {
        method: "POST",
        headers: { origin: ORIGIN, host: "photos.example.test", "content-type": "application/json", ...headers },
        body: JSON.stringify({ photoId }),
      }),
      { params: Promise.resolve({ slug }) },
    );
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const state = async (slug: string) => {
    const res = await gamesRoute.GET(new Request(`${ORIGIN}/api/e/${slug}/games`), { params: Promise.resolve({ slug }) });
    return { status: res.status, json: (await res.json()) as Record<string, any> };
  };

  return { events, photos, games, rules, reactions, spots, getDb, schema, eq, challenges, event, reload, add, setStatus, join, joinFresh, nameFresh, who, vote, state };
}

describe("challenge leaderboard", () => {
  it("counts published photos only, and a photo hidden later takes its point back", async () => {
    const { games, event, add, setStatus, challenges } = await app();
    const party = event({ leaderboard: true });
    add(party.id, "ana", { challengeId: challenges[0].id });
    const second = add(party.id, "ana", { challengeId: challenges[1].id });
    add(party.id, "ben", { challengeId: challenges[0].id, status: "pending" });
    add(party.id, "cleo", { challengeId: challenges[0].id, status: "hidden" });
    add(party.id, "dan", { challengeId: null });
    expect(games.leaderboard(party).guests.map((r) => [r.label, r.score])).toEqual([["ana", 2]]);
    setStatus(second.id, "hidden");
    expect(games.leaderboard(party).guests.map((r) => [r.label, r.score])).toEqual([["ana", 1]]);
  });

  it("ranks tables, and a reset counts only the photos sent after it", async () => {
    const { games, spots, event, reload, add, challenges } = await app();
    const party = event({ leaderboard: true });
    const table = spots.createSpot(party.id, "Table 4");
    add(party.id, "ana", { challengeId: challenges[0].id, spotId: table.id });
    add(party.id, "anon", { challengeId: challenges[1].id, spotId: table.id, name: null });
    const board = games.leaderboard(party);
    // The unnamed guest isn't on the guests' board, but counts for the table.
    expect(board.guests.map((r) => r.label)).toEqual(["ana"]);
    expect(board.places).toMatchObject([{ label: "Table 4", score: 2 }]);

    games.resetGame(party, "leaderboard", Date.now());
    expect(games.leaderboard(reload(party.id))).toEqual({ guests: [], places: [] });
  });
});

describe("photo bingo", () => {
  it("fills a guest's grid from their published photos, shows the waiting ones, and records the bingo once", async () => {
    const { games, event, reload, add, setStatus } = await app();
    const party = event({ bingo: true, bingoSize: 3 });
    const grid = games.guestBingo(party, "ana")!;
    expect(grid.cells).toHaveLength(9);
    expect(grid.cells.every((c) => c.state === "empty")).toBe(true);

    // The guest's own grid order, from the same rule the server uses.
    const ids = games.guestBingo(party, "ana")!.cells.map((c) => c.label);
    const idOf = (label: string) => `chal${String(Number(label.split(" ")[1]) - 1).padStart(4, "0")}`;
    const [a, b, c] = ids.slice(0, 3).map(idOf);
    add(party.id, "ana", { challengeId: a });
    add(party.id, "ana", { challengeId: b });
    const waiting = add(party.id, "ana", { challengeId: c, status: "pending" });
    let mine = games.guestBingo(party, "ana")!;
    expect(mine.cells.slice(0, 3).map((x) => x.state)).toEqual(["done", "done", "pending"]);
    expect(mine.lines).toEqual([]);
    expect(games.syncBingos(party)).toEqual([]);

    setStatus(waiting.id, "visible");
    mine = games.guestBingo(party, "ana")!;
    expect(mine.lines).toContainEqual([0, 1, 2]);
    const first = games.syncBingos(party);
    expect(first).toMatchObject([{ name: "ana" }]);
    // Seen again: the same notice, same time, not a second bingo.
    expect(games.syncBingos(party)).toEqual(first);

    // Hidden by the hosts: the line breaks and the bingo is no longer announced.
    setStatus(waiting.id, "hidden");
    expect(games.syncBingos(party)).toEqual([]);
    setStatus(waiting.id, "visible");
    expect(games.syncBingos(party)).toEqual(first);

    // A reset deals new grids and forgets the bingos.
    games.resetGame(party, "bingo");
    const after = reload(party.id);
    expect(games.syncBingos(after)).toEqual([]);
    expect(games.gamesOf(after).bingoSeed).not.toBe("");
  });

  it("needs enough challenges, and is off unless the hosts turn it on", async () => {
    const { games, event } = await app();
    expect(games.guestBingo(event({ bingo: false }), "ana")).toBeNull();
    // 9 challenges: not enough for 4 × 4.
    expect(games.guestBingo(event({ bingo: true, bingoSize: 4 }), "ana")).toBeNull();
    expect(games.guestGames(event({ bingo: true, bingoSize: 4 }))).toEqual({ bingo: false, leaderboard: false, vote: false });
  });

  it("announces a guest without a name anonymously", async () => {
    const { games, event, add, challenges } = await app();
    const party = event({ bingo: true });
    for (const c of challenges) add(party.id, "anon", { challengeId: c.id, name: null });
    expect(games.syncBingos(party)).toMatchObject([{ name: null }]);
  });
});

describe("photo of the night", () => {
  it("picks its photos from the favorites, the most loved or by hand: published photos only, never videos", async () => {
    const { games, photos, reactions, event, add } = await app();
    const party = event({ vote: true });
    const other = event({ vote: true });
    const p1 = add(party.id, "ana");
    const p2 = add(party.id, "ben");
    const p3 = add(party.id, "cleo");
    const pending = add(party.id, "dan", { status: "pending" });
    const video = add(party.id, "eve", { video: true });
    const foreign = add(other.id, "zed");
    photos.setFavorite([p1.id, p2.id, pending.id, video.id], party.id, true);
    expect(games.pickCandidates(party.id, "favorites")).toEqual([p2.id, p1.id]);

    reactions.setReaction(p3, "x", true);
    reactions.setReaction(p3, "y", true);
    reactions.setReaction(p1, "x", true);
    reactions.setReaction(video, "x", true);
    expect(games.pickCandidates(party.id, "loved", { count: 2 })).toEqual([p3.id, p1.id]);

    expect(games.pickCandidates(party.id, "manual", { photoIds: [p3.id, p1.id] })).toEqual([p3.id, p1.id]);
    for (const bad of [[p1.id, pending.id], [p1.id, video.id], [p1.id, foreign.id], [p1.id, "nope"], "x", Array(13).fill(p1.id)]) {
      expect(() => games.pickCandidates(party.id, "manual", { photoIds: bad })).toThrow(games.VoteError);
    }
    expect(() => games.startVote(party.id, "manual", [p1.id])).toThrow("not_enough");
  });

  it("takes one ballot per guest session, keeps who apart from what, and closes on the most voted", async () => {
    const { games, getDb, schema, event, add, setStatus } = await app();
    const party = event({ vote: true });
    const [p1, p2, p3] = [add(party.id, "ana"), add(party.id, "ben"), add(party.id, "cleo")];
    games.startVote(party.id, "manual", [p1.id, p2.id, p3.id]);
    expect(() => games.startVote(party.id, "manual", [p1.id, p2.id])).toThrow("vote_open");

    expect(games.castBallot(party.id, "guest-1", p2.id)).toBe("ok");
    expect(games.castBallot(party.id, "guest-1", p1.id)).toBe("already_voted");
    expect(games.castBallot(party.id, "guest-2", p2.id)).toBe("ok");
    expect(games.castBallot(party.id, "guest-3", p1.id)).toBe("ok");
    expect(games.castBallot(party.id, "guest-4", "not-in-the-vote")).toBe("not_found");
    expect(games.hasVoted(games.currentVote(party.id)!.id, "guest-1")).toBe(true);
    expect(games.hasVoted(games.currentVote(party.id)!.id, "guest-9")).toBe(false);

    // The ballot box holds keys that name neither the guest nor the photo.
    const ballots = getDb().select().from(schema.gameVoteBallots).all();
    expect(ballots).toHaveLength(3);
    const dump = JSON.stringify(ballots);
    for (const secret of ["guest-1", "guest-2", "guest-3", p1.id, p2.id, p3.id]) expect(dump).not.toContain(secret);
    expect(Object.keys(ballots[0]).sort()).toEqual(["voteId", "voterKey"]);

    // A hidden photo leaves the vote: no ballot for it, nor a win.
    setStatus(p3.id, "hidden");
    expect(games.castBallot(party.id, "guest-5", p3.id)).toBe("not_found");
    expect(games.gamesState(party).vote).toMatchObject({ status: "open", total: 3, candidates: [{ photoId: p1.id, votes: 1 }, { photoId: p2.id, votes: 2 }] });

    const closed = games.closeVote(party.id);
    expect(closed.winnerPhotoId).toBe(p2.id);
    expect(games.castBallot(party.id, "guest-6", p2.id)).toBe("vote_closed");
    expect(() => games.closeVote(party.id)).toThrow("no_vote");
    // The winner, and only the winner, is shown to guests once closed.
    expect(games.isVotePhoto(party, p2.id)).toBe(true);
    expect(games.isVotePhoto(party, p1.id)).toBe(false);
  });

  it("counts a ballot sent twice at the same moment once (the primary key)", async () => {
    const { games, getDb, event, add } = await app();
    const party = event({ vote: true });
    const [p1, p2] = [add(party.id, "ana"), add(party.id, "ben")];
    const vote = games.startVote(party.id, "manual", [p1.id, p2.id]);
    getDb();
    const other = new Database(path.join(env!.dir, "guestroll.db"));
    try {
      const key = games.voterKey(vote.id, "guest-1");
      other.prepare("insert into game_vote_ballots (vote_id, voter_key) values (?, ?)").run(vote.id, key);
      expect(() => other.prepare("insert into game_vote_ballots (vote_id, voter_key) values (?, ?)").run(vote.id, key)).toThrow(/UNIQUE|PRIMARY/);
    } finally {
      other.close();
    }
    // That session's ballot is in: its own attempts add nothing.
    const results = await Promise.all(Array.from({ length: 10 }, async () => games.castBallot(party.id, "guest-1", p1.id)));
    expect(results.every((r) => r === "already_voted")).toBe(true);
    expect(games.gamesState(party).vote!.total).toBe(0);
  });

  it("shows its photos to guests only while the game is on, and a reset forgets it all", async () => {
    const { games, event, reload, add } = await app();
    const party = event({ vote: true });
    const [p1, p2, p3] = [add(party.id, "ana"), add(party.id, "ben"), add(party.id, "cleo")];
    games.startVote(party.id, "manual", [p1.id, p2.id]);
    expect(games.isVotePhoto(party, p1.id)).toBe(true);
    expect(games.isVotePhoto(party, p3.id)).toBe(false);
    games.saveGames(party.id, { ...games.gamesOf(party), vote: false });
    expect(games.isVotePhoto(reload(party.id), p1.id)).toBe(false);

    games.resetGame(party, "vote");
    expect(games.currentVote(party.id)).toBeUndefined();
  });
});

describe("the guests' vote API", () => {
  async function voting(extraEnv: Record<string, string> = {}) {
    const ctx = await app(extraEnv);
    const party = ctx.event({ vote: true });
    const [p1, p2] = [ctx.add(party.id, "ana"), ctx.add(party.id, "ben")];
    ctx.games.startVote(party.id, "manual", [p1.id, p2.id]);
    return { ...ctx, party, p1, p2 };
  }

  it("takes a guest's ballot once and never tells the results", async () => {
    const { party, p1, p2, join, vote, state, games } = await voting();
    join("guest-1", party.id);
    expect((await state(party.slug)).json.vote).toEqual({ id: games.currentVote(party.id)!.id, status: "open", candidates: [p1.id, p2.id], voted: false });
    expect(await vote(party.slug, p1.id)).toEqual({ status: 200, json: { voted: true } });
    expect(await vote(party.slug, p2.id)).toMatchObject({ status: 409, json: { error: "already_voted" } });
    const after = (await state(party.slug)).json;
    expect(after.vote.voted).toBe(true);
    expect(JSON.stringify(after)).not.toMatch(/"votes"|"total"/);
    expect(games.gamesState(party).vote!.total).toBe(1);
  });

  it("refuses other sites, strangers, the hosts' session, the booth and a game turned off", async () => {
    const { party, p1, join, vote, who, games, reload } = await voting();
    join("guest-1", party.id);
    expect(await vote(party.slug, p1.id, { origin: "https://evil.example" })).toMatchObject({ status: 403 });
    who.viewer = { guestId: "guest-2", unlocked: [] };
    expect(await vote(party.slug, p1.id)).toMatchObject({ status: 403 });
    who.viewer = { admin: { all: true }, unlocked: [] };
    expect(await vote(party.slug, p1.id)).toMatchObject({ status: 403 });
    join("kiosk", party.id);
    who.booths = { [party.id]: "booth-key" };
    expect(await vote(party.slug, p1.id)).toMatchObject({ status: 403 });
    who.booths = undefined;
    games.saveGames(party.id, { ...games.gamesOf(reload(party.id)), vote: false });
    expect(await vote(party.slug, p1.id)).toMatchObject({ status: 403, json: { error: "games_off" } });
    expect(games.gamesState({ ...reload(party.id), games: JSON.stringify({ vote: true }) }).vote!.total).toBe(0);
  });

  it("rejects photos outside the vote, malformed ids and a closed vote", async () => {
    const { party, p1, add, join, vote, games } = await voting();
    join("guest-1", party.id);
    const outside = add(party.id, "cleo");
    expect(await vote(party.slug, outside.id)).toMatchObject({ status: 404 });
    expect(await vote(party.slug, 42)).toMatchObject({ status: 400 });
    expect(await vote(party.slug, "x".repeat(200))).toMatchObject({ status: 400 });
    games.closeVote(party.id);
    join("guest-2", party.id);
    expect(await vote(party.slug, p1.id)).toMatchObject({ status: 409, json: { error: "vote_closed" } });
  });

  it("slows down a guest who keeps trying", async () => {
    const { party, p1, join, vote } = await voting();
    join("guest-1", party.id);
    const statuses = [];
    for (let i = 0; i < 7; i++) statuses.push((await vote(party.slug, p1.id)).status);
    expect(statuses[0]).toBe(200);
    expect(statuses.slice(1, 5).every((s) => s === 409)).toBe(true);
    expect(statuses.slice(5)).toEqual([429, 429]);
  });

  it("stops a script that joins again and again behind one address", async () => {
    const { party, p1, join, vote, games } = await voting({ TRUST_PROXY: "true" });
    let accepted = 0;
    let limited = 0;
    for (let i = 0; i < 70; i++) {
      join(`fresh-${i}`, party.id);
      const { status } = await vote(party.slug, p1.id, { "x-forwarded-for": "203.0.113.7" });
      if (status === 200) accepted++;
      if (status === 429) limited++;
    }
    expect(accepted).toBe(60);
    expect(limited).toBe(10);
    expect(games.gamesState(party).vote!.total).toBe(60);
  });

  it("refuses a guest session made after the vote opened, until it is ten minutes old and sent a photo", async () => {
    const { party, p1, add, join, vote, who, games, getDb, schema, eq } = await voting();
    // An old session (before sessions were dated) and one from before the vote both vote.
    join("before-dates", party.id);
    expect((await vote(party.slug, p1.id)).status).toBe(200);
    const opened = games.currentVote(party.id)!;
    join("early", party.id);
    who.since = opened.createdAt - 1;
    expect((await vote(party.slug, p1.id)).status).toBe(200);
    // A cookie thrown away for a fresh one after the vote opened: refused.
    join("fresh", party.id);
    who.since = Date.now();
    expect(await vote(party.slug, p1.id)).toMatchObject({ status: 403, json: { error: "vote_not_eligible" } });
    // Ten minutes on, still no photo: refused; with one sent (even waiting for approval): accepted.
    getDb().update(schema.gameVotes).set({ createdAt: Date.now() - 3_600_000 }).where(eq(schema.gameVotes.id, opened.id)).run();
    who.since = Date.now() - 11 * 60_000;
    expect(await vote(party.slug, p1.id)).toMatchObject({ status: 403, json: { error: "vote_not_eligible" } });
    add(party.id, "fresh", { status: "pending" });
    expect((await vote(party.slug, p1.id)).status).toBe(200);
    expect(games.gamesState(party).vote!.total).toBe(3);
  });

  it("keeps a ceiling per event when there is no address to key on", async () => {
    const { party, p1, join, vote, games } = await voting();
    let accepted = 0;
    let limited = 0;
    for (let i = 0; i < 310; i++) {
      join(`direct-${i}`, party.id);
      const { status } = await vote(party.slug, p1.id);
      if (status === 200) accepted++;
      if (status === 429) limited++;
    }
    expect(accepted).toBe(300);
    expect(limited).toBe(10);
    expect(games.gamesState(party).vote!.total).toBe(300);
  });

  it("never spends the event's ballots on refused ones", async () => {
    const { party, p1, add, join, vote, who, games } = await voting();
    const outside = add(party.id, "cleo");
    // Hundreds of guests sending a photo outside the vote, and fresh sessions that may not vote yet...
    for (let i = 0; i < 320; i++) {
      join(`noise-${i}`, party.id);
      who.since = i % 2 ? Date.now() : undefined;
      expect((await vote(party.slug, i % 2 ? p1.id : outside.id)).status).toBe(i % 2 ? 403 : 404);
    }
    // ...and a real guest still votes.
    join("real", party.id);
    who.since = undefined;
    expect((await vote(party.slug, p1.id)).status).toBe(200);
    expect(games.gamesState(party).vote!.total).toBe(1);
  });

  it("limits new guest sessions per address, on every route that makes one", async () => {
    const { party, joinFresh, nameFresh } = await voting({ TRUST_PROXY: "true" });
    const from = { "x-forwarded-for": "203.0.113.9" };
    const statuses = [];
    for (let i = 0; i < 60; i++) statuses.push(i % 2 ? await joinFresh(party.slug, from) : await nameFresh(party.slug, from));
    expect(statuses.every((s) => s === 200)).toBe(true);
    expect(await joinFresh(party.slug, from)).toBe(429);
    expect(await nameFresh(party.slug, from)).toBe(429);
    // Another address still joins, and so does a guest who already has a session.
    expect(await joinFresh(party.slug, { "x-forwarded-for": "203.0.113.10" })).toBe(200);
    expect(await nameFresh(party.slug, from, "known")).toBe(200);
  });

  it("keeps a much higher ceiling of new guest sessions per event", async () => {
    const { party, joinFresh } = await voting();
    const statuses = [];
    for (let i = 0; i < 1_002; i++) statuses.push(await joinFresh(party.slug));
    expect(statuses.slice(0, 1_000).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(1_000)).toEqual([429, 429]);
  });

  it("limits how often a guest changes their name", async () => {
    const { party, nameFresh } = await voting();
    const statuses = [];
    for (let i = 0; i < 22; i++) statuses.push(await nameFresh(party.slug, {}, "same-guest"));
    expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(20)).toEqual([429, 429]);
  });
});
