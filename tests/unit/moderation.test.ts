import { describe, expect, it } from "vitest";
import { BRIGHT_ABOVE, DARK_BELOW, lumaStats, UNIFORM_BELOW } from "@/lib/images/analysis";
import { bestOfGroup, distanceInGroup, duplicateGroups, type GroupMember } from "@/lib/moderation/groups";
import { levelFor, NUDITY_FLAG_AT, photoFlags, type PhotoMetrics } from "@/lib/moderation/reasons";
import { DEFAULT_AUTO_MODERATION, isAutoModerationInput, parseAutoModeration, readAutoModeration, type AutoModeration } from "@/lib/moderation/settings";

const all = (level: "off" | "flag" | "hold"): AutoModeration => ({ blurry: level, exposure: level, pocket: level, duplicate: level, nudity: level });
const metrics = (m: Partial<PhotoMetrics>): PhotoMetrics => ({ sharpness: 300, brightness: 120, contrast: 50, nudity: null, duplicateDistance: null, ...m });
const reasons = (m: Partial<PhotoMetrics>, settings = all("flag"), blurryBelow = 40) => photoFlags(metrics(m), settings, blurryBelow).map((f) => f.reason);

describe("automatic moderation settings", () => {
  it("defaults to the hints every event had, nothing held, the nudity check off", () => {
    expect(readAutoModeration("{}")).toEqual(DEFAULT_AUTO_MODERATION);
    expect(readAutoModeration(null)).toEqual(DEFAULT_AUTO_MODERATION);
    expect(readAutoModeration("not json")).toEqual(DEFAULT_AUTO_MODERATION);
    expect(Object.values(DEFAULT_AUTO_MODERATION)).not.toContain("hold");
    expect(DEFAULT_AUTO_MODERATION.nudity).toBe("off");
  });

  it("keeps known levels and drops anything else", () => {
    expect(parseAutoModeration({ nudity: "hold", blurry: "off", pocket: "sometimes", other: "hold" })).toEqual({ ...DEFAULT_AUTO_MODERATION, nudity: "hold", blurry: "off" });
    expect(isAutoModerationInput({ nudity: "hold" })).toBe(true);
    expect(isAutoModerationInput({ nudity: "maybe" })).toBe(false);
    expect(isAutoModerationInput({ faces: "flag" })).toBe(false);
    expect(isAutoModerationInput(["flag"])).toBe(false);
  });
});

describe("photo flags", () => {
  it("leaves a sharp, well exposed photo alone", () => {
    expect(reasons({})).toEqual([]);
  });

  it("flags blur under the event's threshold, more surely the flatter it is", () => {
    const [soft] = photoFlags(metrics({ sharpness: 35 }), all("flag"), 40);
    const [flat] = photoFlags(metrics({ sharpness: 2 }), all("flag"), 40);
    expect(soft.reason).toBe("blurry");
    expect(soft.confidence).toBeGreaterThanOrEqual(0.5);
    expect(flat.confidence).toBeGreaterThan(soft.confidence);
    expect(reasons({ sharpness: 35 }, all("flag"), 20)).toEqual([]);
  });

  it("tells too dark and overexposed apart from a dim but real scene", () => {
    expect(reasons({ brightness: DARK_BELOW - 10 })).toEqual(["dark"]);
    expect(reasons({ brightness: DARK_BELOW + 10 })).toEqual([]);
    expect(reasons({ brightness: BRIGHT_ABOVE + 10 })).toEqual(["bright"]);
    // -1: the file couldn't be read, never "dark".
    expect(reasons({ brightness: -1 })).toEqual([]);
  });

  it("calls a nearly uniform frame a pocket shot, and nothing else", () => {
    expect(reasons({ brightness: 5, contrast: 2, sharpness: 0 })).toEqual(["pocket"]);
    expect(reasons({ brightness: 5, contrast: UNIFORM_BELOW + 5, sharpness: 0 }).sort()).toEqual(["blurry", "dark"]);
    // Pocket off: the frame still isn't reported as blurry or dark.
    expect(reasons({ brightness: 5, contrast: 2, sharpness: 0 }, { ...all("flag"), pocket: "off" })).toEqual([]);
  });

  it("flags nudity from its threshold, with the model's own probability", () => {
    expect(photoFlags(metrics({ nudity: NUDITY_FLAG_AT + 20 }), all("flag"), 40)).toEqual([{ reason: "nudity", confidence: (NUDITY_FLAG_AT + 20) / 100 }]);
    expect(reasons({ nudity: NUDITY_FLAG_AT - 1 })).toEqual([]);
    expect(reasons({ nudity: 99 }, { ...all("flag"), nudity: "off" })).toEqual([]);
  });

  it("flags duplicates, surer the closer the copy, most certain first", () => {
    const flags = photoFlags(metrics({ duplicateDistance: 0, sharpness: 39 }), all("flag"), 40);
    expect(flags.map((f) => f.reason)).toEqual(["duplicate", "blurry"]);
    expect(flags[0].confidence).toBe(1);
    expect(photoFlags(metrics({ duplicateDistance: 8 }), all("flag"), 40)[0].confidence).toBeLessThan(0.6);
  });

  it("holds when any flagging check holds", () => {
    const flags = photoFlags(metrics({ sharpness: 1, duplicateDistance: 2 }), { ...all("flag"), duplicate: "hold" }, 40);
    expect(levelFor(flags, { ...all("flag"), duplicate: "hold" })).toBe("hold");
    expect(levelFor(flags, all("flag"))).toBe("flag");
    expect(levelFor([], all("hold"))).toBe("off");
  });
});

describe("luma", () => {
  it("measures mean and spread", () => {
    expect(lumaStats(new Uint8Array(100).fill(40))).toEqual({ mean: 40, deviation: 0 });
    const halves = new Uint8Array(100).map((_, i) => (i < 50 ? 0 : 200));
    expect(lumaStats(halves)).toEqual({ mean: 100, deviation: 100 });
  });
});

describe("duplicate groups", () => {
  const member = (id: string, m: Partial<GroupMember> = {}): GroupMember => ({
    id,
    duplicateOf: null,
    hash: "0000000000000000",
    createdAt: Number(id.replace(/\D/g, "")) || 0,
    hidden: false,
    favorite: false,
    hearts: 0,
    sharpness: 100,
    guestId: "g",
    spotId: null,
    flags: 0,
    ...m,
  });

  it("joins chains of links into one group, earliest first, and leaves singles out", () => {
    const { groups, groupOf } = duplicateGroups([
      member("p1"),
      member("p2", { duplicateOf: "p1" }),
      member("p3", { duplicateOf: "p2" }),
      member("p4"),
      member("p5", { duplicateOf: "p4", hidden: true }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].id).toBe("p1");
    expect(groups[0].members).toEqual(["p1", "p2", "p3"]);
    expect(groupOf.get("p3")).toBe(groups[0]);
    // p4's only copy is hidden: no group left.
    expect(groupOf.has("p4")).toBe(false);
  });

  it("keeps the sharpest of a burst, unless the hosts or the guests preferred another", () => {
    const burst = [member("p1", { sharpness: 50 }), member("p2", { duplicateOf: "p1", sharpness: 400 }), member("p3", { duplicateOf: "p1", sharpness: 200 })];
    expect(bestOfGroup(burst)).toBe("p2");
    expect(bestOfGroup([burst[0], burst[1], { ...burst[2], favorite: true }])).toBe("p3");
    expect(bestOfGroup([{ ...burst[0], hearts: 5 }, burst[1], burst[2]])).toBe("p1");
    // A flagged copy (dark, blurry…) loses its place.
    expect(bestOfGroup([burst[0], { ...burst[1], flags: 2 }, burst[2]])).toBe("p3");
    // A tie goes to the earliest.
    expect(bestOfGroup([member("p1", { sharpness: null }), member("p2", { duplicateOf: "p1", sharpness: null })])).toBe("p1");
  });

  it("measures how close a photo is to the rest of its group", () => {
    const { groupOf } = duplicateGroups([member("p1"), member("p2", { duplicateOf: "p1", hash: "000000000000000f" })]);
    const hashes = new Map([
      ["p1", "0000000000000000"],
      ["p2", "000000000000000f"],
    ]);
    expect(distanceInGroup("p2", groupOf.get("p2"), hashes)).toBe(4);
    expect(distanceInGroup("p9", undefined, hashes)).toBeNull();
  });
});
