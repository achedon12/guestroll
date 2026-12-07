import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { parseTheme, THEME_COOKIE, type Theme } from "./theme";

export const getTheme = cache(async function getTheme(): Promise<Theme> {
  return parseTheme((await cookies()).get(THEME_COOKIE)?.value);
});
