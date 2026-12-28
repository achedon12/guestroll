import { describe, expect, it } from "vitest";
import { hasCjk, textEm } from "@/lib/cjk";

describe("hasCjk", () => {
  it("finds Chinese and Japanese anywhere in a line", () => {
    expect(hasCjk("春天的婚禮晚宴")).toBe(true);
    expect(hasCjk("Photo by 王小明")).toBe(true);
    expect(hasCjk("ひらがな")).toBe(true);
    expect(hasCjk("ㄅㄆㄇ")).toBe(true);
    expect(hasCjk("ㆠ")).toBe(true); // bopomofo for Taiwanese Hokkien
    expect(hasCjk("ㇰ")).toBe(true); // small kana for Ainu
    expect(hasCjk("、")).toBe(true);
    expect(hasCjk("Ａ")).toBe(true); // full-width Latin
    expect(hasCjk("𠀋")).toBe(true); // outside the BMP
  });

  it("leaves Latin text, accents and emoji to the event's own font", () => {
    expect(hasCjk("")).toBe(false);
    expect(hasCjk("Julie & Thomas")).toBe(false);
    expect(hasCjk("Château d'Été — 17/10")).toBe(false);
    expect(hasCjk("📷🎉")).toBe(false);
  });
});

describe("textEm", () => {
  it("counts a CJK character as a full em and a Latin one as 0.6", () => {
    expect(textEm("")).toBe(0);
    expect(textEm("abcde")).toBeCloseTo(3);
    expect(textEm("餐會")).toBe(2);
    expect(textEm("A餐")).toBeCloseTo(1.6);
  });

  it("counts a CJK character outside the BMP once, and an emoji as two Latin ones", () => {
    expect(textEm("𠀋")).toBe(1);
    expect(textEm("🎉🎉")).toBeCloseTo(2.4);
  });
});
