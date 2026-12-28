import { describe, expect, it } from "vitest";
import { negotiateLocale } from "@/lib/i18n/negotiate";

describe("negotiateLocale", () => {
  it("picks the best supported language by q-value", () => {
    expect(negotiateLocale("it-IT,it;q=0.9,en;q=0.8", "en")).toBe("it");
    expect(negotiateLocale("es-MX,es;q=0.9", "en")).toBe("es");
    expect(negotiateLocale("de-AT,de;q=0.9,fr;q=0.5,en;q=0.7", "en")).toBe("de");
    expect(negotiateLocale("pt-BR,pt;q=0.9,fr;q=0.5,en;q=0.7", "es")).toBe("pt");
    expect(negotiateLocale("pt-PT", "en")).toBe("pt");
    expect(negotiateLocale("nl-BE,fr;q=0.9", "en")).toBe("nl");
    expect(negotiateLocale("ja-JP,ja;q=0.9,fr;q=0.5,en;q=0.7", "es")).toBe("en");
    expect(negotiateLocale("en;q=0.2,fr-CA", "en")).toBe("fr");
  });

  it("matches a language with a region code", () => {
    expect(negotiateLocale("zh-TW,zh;q=0.9,en;q=0.8", "en")).toBe("zh-TW");
    expect(negotiateLocale("ZH-tw", "en")).toBe("zh-TW");
    expect(negotiateLocale("zh-Hant-TW,en;q=0.5", "en")).toBe("zh-TW");
    expect(negotiateLocale("zh-CN,zh;q=0.9", "fr")).toBe("zh-TW");
    expect(negotiateLocale("zh", "en")).toBe("zh-TW");
    expect(negotiateLocale("en;q=0.9,zh-TW;q=0.5", "fr")).toBe("en");
    expect(negotiateLocale("tw,zh-;q=0", "de")).toBe("de");
  });

  it("falls back to the default for unsupported, empty or malformed headers", () => {
    expect(negotiateLocale("ja,ko", "fr")).toBe("fr");
    expect(negotiateLocale(null, "it")).toBe("it");
    expect(negotiateLocale(";;;,q=abc", "en")).toBe("en");
    expect(negotiateLocale("fr;q=0", "en")).toBe("en");
  });
});
