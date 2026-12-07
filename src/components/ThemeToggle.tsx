"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useT } from "@/components/I18nProvider";
import { cn } from "@/components/ui";
import { THEME_COOKIE, THEMES, type Theme } from "@/lib/theme/theme";

const ICONS = { system: Monitor, light: Sun, dark: Moon };
const THEME_EVENT = "guestroll:theme";

function applyTheme(theme: Theme) {
  if (theme === "system") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.dataset.theme = theme;
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=31536000; samesite=lax`;
}

/**
 * Writes the choice to a cookie (read by the root layout on the next request,
 * so the page is rendered in the right theme with no flash) and applies it now.
 */
export function ThemeToggle({
  initial,
  refresh = false,
  className,
}: {
  initial: Theme;
  /** Render the page again on the server after a change, for content picked by theme there (the home page's screenshots). */
  refresh?: boolean;
  className?: string;
}) {
  const t = useT();
  const router = useRouter();
  const [theme, setTheme] = useState(initial);

  // A page may have two toggles (the home page: header and footer): each follows the other's choice.
  useEffect(() => {
    const follow = (e: Event) => setTheme((e as CustomEvent<Theme>).detail);
    window.addEventListener(THEME_EVENT, follow);
    return () => window.removeEventListener(THEME_EVENT, follow);
  }, []);

  function choose(next: Theme) {
    setTheme(next);
    applyTheme(next);
    window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: next }));
    if (refresh) router.refresh();
  }

  return (
    <div role="radiogroup" aria-label={t("common.theme")} className={cn("inline-flex rounded-md p-0.5 ring-1 ring-line", className)}>
      {THEMES.map((option) => {
        const Icon = ICONS[option];
        return (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={theme === option}
            aria-label={t(`common.themes.${option}`)}
            title={t(`common.themes.${option}`)}
            onClick={() => choose(option)}
            className={cn("grid size-7 place-items-center rounded transition-colors", theme === option ? "bg-sunken text-ink" : "text-ink-muted hover:text-ink")}
          >
            <Icon className="size-4" aria-hidden />
          </button>
        );
      })}
    </div>
  );
}
