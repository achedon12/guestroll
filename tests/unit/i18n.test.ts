import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";

/** Every leaf key of a messages tree, dotted: `guest.takePhoto`. */
function keys(tree: object, prefix = ""): string[] {
  return Object.entries(tree).flatMap(([key, value]) => (typeof value === "object" && value !== null ? keys(value, `${prefix}${key}.`) : [`${prefix}${key}`]));
}

describe("translations", () => {
  const english = keys(messages.en);

  it.each(Object.keys(messages).filter((locale) => locale !== "en"))("%s has every English string", (locale) => {
    const own = new Set(keys(messages[locale as keyof typeof messages]));
    expect(english.filter((key) => !own.has(key))).toEqual([]);
  });
});
