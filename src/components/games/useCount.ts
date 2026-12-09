"use client";

import { useCallback } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { formatNumber } from "@/lib/format";
import { pluralSuffix } from "@/lib/i18n/plural";
import type { MessageKey } from "@/lib/i18n/translate";

/** Plural keys of the games (`…One` / `…Other`), filled with the number in the reader's format. */
type CountKey = "games.votes" | "games.voteTotal" | "games.bingoCount" | "games.bingoDone" | "games.score";

export function useCount() {
  const t = useT();
  const locale = useLocale();
  return useCallback((key: CountKey, n: number) => t(`${key}${pluralSuffix(locale, n)}` as MessageKey, { n: formatNumber(n, locale) }), [t, locale]);
}
