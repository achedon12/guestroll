import { describe, expect, it } from "vitest";
import { resetIn } from "@/lib/demo/countdown";
import { messages } from "@/lib/i18n/messages";

const MINUTE = 60_000;

describe("the demo banner's countdown", () => {
  it("counts minutes under an hour and a half, rounded up", () => {
    expect(resetIn("en", 23 * MINUTE)).toBe("in 23 minutes");
    expect(resetIn("en", 22 * MINUTE + 1)).toBe("in 23 minutes");
    expect(resetIn("en", 89 * MINUTE)).toBe("in 89 minutes");
  });

  it("never says less than a minute", () => {
    expect(resetIn("en", 5_000)).toBe("in 1 minute");
    expect(resetIn("en", 0)).toBe("in 1 minute");
  });

  it("counts hours beyond that", () => {
    expect(resetIn("en", 3 * 60 * MINUTE)).toBe("in 3 hours");
    expect(resetIn("en", 20 * 60 * MINUTE + 10 * MINUTE)).toBe("in 20 hours");
  });

  it("speaks the visitor's language", () => {
    expect(resetIn("fr", 23 * MINUTE)).toBe("dans 23 minutes");
    expect(resetIn("de", 23 * MINUTE)).toBe("in 23 Minuten");
    expect(resetIn("es", 23 * MINUTE)).toBe("dentro de 23 minutos");
    expect(resetIn("it", 23 * MINUTE)).toBe("tra 23 minuti");
  });

  it("is placed by every language's sentence, with the local time, no time zone name", () => {
    for (const locale of Object.keys(messages) as (keyof typeof messages)[]) {
      const sentence = messages[locale].demo.reset;
      expect(sentence, locale).toContain("{in}");
      expect(sentence, locale).toContain("{time}");
      expect(sentence, locale).not.toContain("UTC");
    }
  });
});
