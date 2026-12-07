import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";
import { createTranslator } from "@/lib/i18n/translate";

function keys(node: object, prefix = ""): string[] {
  return Object.entries(node).flatMap(([k, v]) => (typeof v === "string" ? [`${prefix}${k}`] : keys(v, `${prefix}${k}.`)));
}

describe("i18n", () => {
  it("has the same keys in every locale", () => {
    for (const locale of Object.keys(messages) as (keyof typeof messages)[]) {
      expect(keys(messages[locale]).sort(), locale).toEqual(keys(messages.en).sort());
    }
  });

  // The compiler checks the keys, not what's inside the strings: a translation
  // that drops or renames `{n}` would show the raw token, or no number at all.
  it("keeps the same {placeholders} in every locale", () => {
    const at = (node: object, key: string) => key.split(".").reduce<unknown>((n, part) => (n as Record<string, unknown>)[part], node) as string;
    const tokens = (text: string) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();
    for (const locale of Object.keys(messages) as (keyof typeof messages)[]) {
      const wrong = keys(messages.en).filter((key) => tokens(at(messages[locale], key)).join() !== tokens(at(messages.en, key)).join());
      expect(wrong, locale).toEqual([]);
    }
  });

  it("interpolates variables and falls back to the key", () => {
    const t = createTranslator(messages.en);
    expect(t("guest.remaining", { n: 3 })).toBe("3 photos left");
    expect(t("nope.missing" as never)).toBe("nope.missing");
  });
});
