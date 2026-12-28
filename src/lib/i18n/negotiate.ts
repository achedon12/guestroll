import { LOCALES, type Locale } from "@/lib/constants";

/**
 * Picks the first supported language from an Accept-Language header, honouring
 * q-values. Guests at an international wedding each get their own language
 * without anyone configuring anything.
 */
export function negotiateLocale(header: string | null, fallback: Locale): Locale {
  if (!header) return fallback;
  const ranked = header
    .split(",")
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      return { tag: tag.toLowerCase(), q: q ? Number(q.slice(2)) : 1, index };
    })
    .filter((entry) => entry.tag && Number.isFinite(entry.q) && entry.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const entry of ranked) {
    const locale = matchLocale(entry.tag);
    if (locale) return locale;
  }
  return fallback;
}

/**
 * "zh-tw" → zh-TW, "de-at" → de, then any locale of the same language:
 * "zh-cn" or "zh-hk" get zh-TW while it is the only Chinese one.
 */
function matchLocale(tag: string): Locale | undefined {
  const lang = tag.split("-")[0];
  return (
    LOCALES.find((locale) => locale.toLowerCase() === tag) ??
    LOCALES.find((locale) => locale.toLowerCase() === lang) ??
    LOCALES.find((locale) => locale.toLowerCase().split("-")[0] === lang)
  );
}
