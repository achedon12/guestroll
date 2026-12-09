import { describe, expect, it } from "vitest";
import {
  applyGamesChange,
  bingoGrid,
  bingoLines,
  completedLines,
  DEFAULT_GAMES,
  guestScore,
  hasBingo,
  parseGames,
  rankGuests,
  rankPlaces,
  LATE_VOTER_MS,
  voteEligibility,
  readGames,
  voteWinner,
  type ChallengeHit,
} from "@/lib/games/rules";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `c${String(i).padStart(7, "0")}`);
const hit = (guestId: string, challengeId: string, createdAt: number, extra: Partial<ChallengeHit> = {}): ChallengeHit => ({ guestId, guestName: guestId, challengeId, spotId: null, createdAt, ...extra });

describe("games settings", () => {
  it("are all off by default, for events made before the games and for anything malformed", () => {
    expect(readGames(null)).toEqual(DEFAULT_GAMES);
    expect(readGames("not json")).toEqual(DEFAULT_GAMES);
    expect(readGames('{"bingo":"yes","bingoSize":5,"leaderboardSince":"x"}')).toEqual(DEFAULT_GAMES);
    expect(DEFAULT_GAMES).toMatchObject({ leaderboard: false, leaderboardGuests: false, bingo: false, vote: false });
    expect(parseGames({ bingo: true, bingoSize: 4 })).toMatchObject({ bingo: true, bingoSize: 4, vote: false });
  });

  it("let the hosts change the switches and the grid, never the reset marks", () => {
    const current = { ...DEFAULT_GAMES, leaderboardSince: 5, bingoSeed: "abc" };
    expect(applyGamesChange(current, { vote: true, bingoSize: 4, leaderboardSince: 0, bingoSeed: "zzz" })).toEqual({ ...current, vote: true, bingoSize: 4 });
    expect(applyGamesChange(current, { vote: "on" })).toBeNull();
    expect(applyGamesChange(current, { bingoSize: 5 })).toBeNull();
    expect(applyGamesChange(current, null)).toBeNull();
  });
});

describe("bingo", () => {
  it("deals each guest their own grid of distinct challenges, the same on every visit", () => {
    const challenges = ids(12);
    const a = bingoGrid(challenges, 3, "guest-a", "seed")!;
    expect(a).toHaveLength(9);
    expect(new Set(a).size).toBe(9);
    expect(a.every((id) => challenges.includes(id))).toBe(true);
    expect(bingoGrid(challenges, 3, "guest-a", "seed")).toEqual(a);
    // Another guest, or the same after a reset (a new seed), gets another grid.
    expect(bingoGrid(challenges, 3, "guest-b", "seed")).not.toEqual(a);
    expect(bingoGrid(challenges, 3, "guest-a", "other")).not.toEqual(a);
    expect(bingoGrid(ids(16), 4, "g")!).toHaveLength(16);
  });

  it("needs as many challenges as cells", () => {
    expect(bingoGrid(ids(8), 3, "g")).toBeNull();
    expect(bingoGrid([...ids(8), "c0000000"], 3, "g")).toBeNull();
    expect(bingoGrid(ids(15), 4, "g")).toBeNull();
  });

  it("knows rows, columns and both diagonals", () => {
    const lines = bingoLines(3);
    expect(lines).toHaveLength(8);
    expect(lines).toContainEqual([0, 1, 2]);
    expect(lines).toContainEqual([0, 3, 6]);
    expect(lines).toContainEqual([0, 4, 8]);
    expect(lines).toContainEqual([2, 4, 6]);
    expect(bingoLines(4)).toHaveLength(10);
  });

  it("is a bingo once a whole line is answered, not before", () => {
    const grid = ids(9);
    const done = new Set([grid[0], grid[1], grid[3], grid[5], grid[7]]);
    expect(hasBingo(grid, done)).toBe(false);
    done.add(grid[2]);
    expect(completedLines(grid, done)).toEqual([[0, 1, 2]]);
    done.add(grid[4]);
    // The rows 0-1-2 and 3-4-5, and the column 1-4-7.
    expect(completedLines(grid, done)).toHaveLength(3);
    // A challenge answered outside the grid fills nothing.
    expect(hasBingo(grid, new Set(["elsewhere"]))).toBe(false);
  });
});

describe("leaderboard", () => {
  const known = new Set(["c1", "c2", "c3"]);

  it("counts each challenge once per guest: ten photos of the same prove nothing", () => {
    const hits = [hit("ana", "c1", 1), hit("ana", "c1", 2), hit("ana", "c1", 3), hit("ben", "c1", 4), hit("ben", "c2", 5)];
    expect(rankGuests(hits, known)).toEqual([
      { key: "ben", label: "ben", score: 2, rank: 1 },
      { key: "ana", label: "ana", score: 1, rank: 2 },
    ]);
  });

  it("breaks a tie by who got there first, and shares a rank only on a true tie", () => {
    const hits = [hit("ana", "c1", 10), hit("ana", "c2", 30), hit("ben", "c1", 5), hit("ben", "c2", 20), hit("cleo", "c3", 20), hit("dan", "c3", 20, { guestName: "dan" })];
    const board = rankGuests(hits, known);
    expect(board.map((r) => [r.label, r.rank])).toEqual([
      ["ben", 1],
      ["ana", 2],
      ["cleo", 3],
      ["dan", 3],
    ]);
  });

  it("leaves out guests without a name, removed challenges and nothing else", () => {
    const hits = [hit("anon", "c1", 1, { guestName: null }), hit("anon", "c2", 2, { guestName: null }), hit("ana", "gone", 3), hit("ana", "c3", 4)];
    expect(rankGuests(hits, known)).toEqual([{ key: "ana", label: "ana", score: 1, rank: 1 }]);
    // Their own score still counts on their page.
    expect(guestScore(hits, known, "anon")).toBe(2);
    expect(guestScore(hits, known, "ana")).toBe(1);
  });

  it("names a guest by their latest name", () => {
    const hits = [hit("g", "c1", 1, { guestName: "Cam" }), hit("g", "c2", 5, { guestName: "Camille" }), hit("g", "c3", 3, { guestName: null })];
    expect(rankGuests(hits, known)[0].label).toBe("Camille");
  });

  it("ranks places by guests and challenges answered from them, ignoring places deleted since", () => {
    const labels = new Map([
      ["t1", "Table 1"],
      ["t2", "Table 2"],
    ]);
    const hits = [
      hit("ana", "c1", 1, { spotId: "t1" }),
      hit("ana", "c1", 2, { spotId: "t1" }),
      hit("ben", "c1", 3, { spotId: "t1" }),
      hit("cleo", "c1", 1, { spotId: "t2" }),
      hit("cleo", "c2", 1, { spotId: "t2" }),
      hit("cleo", "c3", 9, { spotId: "t2" }),
      hit("dan", "c1", 1, { spotId: "deleted" }),
      hit("eve", "c1", 1, { spotId: null, guestName: null }),
    ];
    expect(rankPlaces(hits, known, labels)).toEqual([
      { key: "t2", label: "Table 2", score: 3, rank: 1 },
      { key: "t1", label: "Table 1", score: 2, rank: 2 },
    ]);
  });

  it("stops at the limit", () => {
    const hits = Array.from({ length: 20 }, (_, i) => hit(`g${i}`, "c1", i));
    expect(rankGuests(hits, known, 5)).toHaveLength(5);
  });
});

describe("vote", () => {
  it("goes to the most voted photo, a tie to the one the hosts listed first", () => {
    expect(
      voteWinner([
        { photoId: "a", position: 0, votes: 2 },
        { photoId: "b", position: 1, votes: 5 },
      ]),
    ).toBe("b");
    expect(
      voteWinner([
        { photoId: "b", position: 1, votes: 3 },
        { photoId: "a", position: 0, votes: 3 },
      ]),
    ).toBe("a");
  });

  it("has no winner without a vote", () => {
    expect(voteWinner([])).toBeNull();
    expect(voteWinner([{ photoId: "a", position: 0, votes: 0 }])).toBeNull();
  });
});

describe("who may vote", () => {
  const opened = 1_000_000;
  it("lets in a session from before the vote, or from before sessions were dated", () => {
    expect(voteEligibility({}, opened, 0, opened + 1)).toBe(true);
    expect(voteEligibility({ since: opened - 1 }, opened, 0, opened + 1)).toBe(true);
  });
  it("makes a later session wait and send a photo", () => {
    const since = opened + 5;
    expect(voteEligibility({ since }, opened, 0, since + 1)).toBe(false);
    expect(voteEligibility({ since }, opened, 3, since + LATE_VOTER_MS - 1)).toBe(false);
    expect(voteEligibility({ since }, opened, 0, since + LATE_VOTER_MS)).toBe(false);
    expect(voteEligibility({ since }, opened, 1, since + LATE_VOTER_MS)).toBe(true);
  });
});
