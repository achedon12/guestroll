import type { Locale } from "@/lib/constants";

/**
 * The suffix of the key to use for a count: strings that change with the number
 * come in pairs, `…One` and `…Other`. French says "0 photo", English "0 photos":
 * the language's own rules decide.
 */
export function pluralSuffix(locale: Locale, n: number): "One" | "Other" {
  return new Intl.PluralRules(locale).select(n) === "one" ? "One" : "Other";
}
