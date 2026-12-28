import { LOCALES, type Locale } from "@/lib/constants";

export const LOCALE_COOKIE = "gr_locale";

/** Each language in its own name, for the language picker. */
export const LOCALE_NAMES: Record<Locale, string> = { en: "English", fr: "Français", it: "Italiano", es: "Español", de: "Deutsch", pt: "Português", nl: "Nederlands", "zh-TW": "繁體中文" };

export function parseLocale(value: string | undefined | null): Locale | null {
  return value && (LOCALES as readonly string[]).includes(value) ? (value as Locale) : null;
}

// A fixed table rather than Intl.DisplayNames: Node's ICU and the browser's can
// word it differently, and the server-rendered select would then not hydrate.
const NAMES_IN: Record<Locale, Record<Locale, string>> = {
  en: { en: "English", fr: "French", it: "Italian", es: "Spanish", de: "German", pt: "Portuguese", nl: "Dutch", "zh-TW": "Traditional Chinese" },
  fr: { en: "anglais", fr: "français", it: "italien", es: "espagnol", de: "allemand", pt: "portugais", nl: "néerlandais", "zh-TW": "chinois traditionnel" },
  it: { en: "inglese", fr: "francese", it: "italiano", es: "spagnolo", de: "tedesco", pt: "portoghese", nl: "olandese", "zh-TW": "cinese tradizionale" },
  es: { en: "inglés", fr: "francés", it: "italiano", es: "español", de: "alemán", pt: "portugués", nl: "neerlandés", "zh-TW": "chino tradicional" },
  de: { en: "Englisch", fr: "Französisch", it: "Italienisch", es: "Spanisch", de: "Deutsch", pt: "Portugiesisch", nl: "Niederländisch", "zh-TW": "Traditionelles Chinesisch" },
  pt: { en: "inglês", fr: "francês", it: "italiano", es: "espanhol", de: "alemão", pt: "português", nl: "neerlandês", "zh-TW": "chinês tradicional" },
  nl: { en: "Engels", fr: "Frans", it: "Italiaans", es: "Spaans", de: "Duits", pt: "Portugees", nl: "Nederlands", "zh-TW": "Traditioneel Chinees" },
  "zh-TW": { en: "英文", fr: "法文", it: "義大利文", es: "西班牙文", de: "德文", pt: "葡萄牙文", nl: "荷蘭文", "zh-TW": "繁體中文" },
};

/** `locale`'s name written in `inLocale` ("italien" for it in fr). */
export function localeDisplayName(locale: Locale, inLocale: Locale): string {
  return NAMES_IN[inLocale][locale];
}

/** "Italiano (italien)": findable by whoever speaks it, readable by whoever doesn't. */
export function localeOptionLabel(locale: Locale, inLocale: Locale): string {
  return locale === inLocale ? LOCALE_NAMES[locale] : `${LOCALE_NAMES[locale]} (${localeDisplayName(locale, inLocale)})`;
}
