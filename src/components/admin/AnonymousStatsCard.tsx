"use client";

import { ChartColumn } from "lucide-react";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { ADMIN_FOOTER_ID } from "@/components/admin/AdminFooter";
import { useT } from "@/components/I18nProvider";
import { Button, cn } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";

// On a phone the answers stack, full width, and a long label wraps instead of pushing the page sideways.
const STACKED = "max-sm:h-auto max-sm:min-h-11 max-sm:w-full max-sm:py-2 max-sm:whitespace-normal max-sm:text-center";

/**
 * The dashboard's one-time notice that anonymous statistics are sent
 * (`statsNoticeAllowed` decided on the server): what goes out, a link to the
 * exact request, "Turn off" in one click and "OK". In the flow of the page,
 * at its end: no popup, nothing above it moves. Either answer is stored on
 * the server, so it never shows again, in any browser.
 *
 * The status line is always in the page, so screen readers announce what it
 * says once filled; after "Turn off", focus goes to the card's title, since
 * the buttons it was on are gone.
 */
export function AnonymousStatsCard({ className }: { className?: string }) {
  const t = useT();
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const [state, setState] = useState<"showing" | "off" | "gone">("showing");
  const [busy, setBusy] = useState<"off" | "ok">();
  const [error, setError] = useState<string>();

  async function answer(turnOff: boolean) {
    setBusy(turnOff ? "off" : "ok");
    setError(undefined);
    try {
      if (turnOff) await api("/api/admin/anonymous-stats", { method: "PUT", body: { enabled: false } });
      else await api("/api/admin/anonymous-stats/dismiss", { method: "POST" });
      setState(turnOff ? "off" : "gone");
      if (turnOff) requestAnimationFrame(() => title.current?.focus({ preventScroll: true }));
      else document.getElementById(ADMIN_FOOTER_ID)?.focus({ preventScroll: true });
    } catch (err) {
      setError(errorText(t, err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(undefined);
    }
  }

  if (state === "gone") return null;

  return (
    <aside aria-labelledby={titleId} data-stats-card className={cn("flex gap-4 rounded-xl bg-surface p-5 ring-1 ring-line", className)}>
      <span aria-hidden className="hidden size-10 shrink-0 place-items-center rounded-full bg-sunken text-ink-soft sm:grid">
        <ChartColumn className="size-5" />
      </span>
      <div className="min-w-0 flex-1 space-y-3">
        <div className="space-y-1">
          <h2 id={titleId} ref={title} tabIndex={-1} className="rounded-sm text-[17px] font-semibold text-ink outline-none focus:outline-2 focus:outline-offset-4 focus:outline-ink">
            {t("admin.anonymousStats.title")}
          </h2>
          {state === "showing" && <p className="max-w-prose text-sm text-pretty text-ink-muted">{t("admin.anonymousStats.noticeBody")}</p>}
          <p role="status" data-stats-card-status className={cn("max-w-prose text-sm text-pretty", error ? "font-medium text-danger" : "text-ink-muted")}>
            {error ?? (state === "off" ? t("admin.anonymousStats.noticeOff") : "")}
          </p>
        </div>
        {state === "showing" && (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <Button onClick={() => answer(false)} loading={busy === "ok"} disabled={busy !== undefined} className={STACKED}>
              {t("admin.anonymousStats.noticeOk")}
            </Button>
            <Button variant="secondary" onClick={() => answer(true)} loading={busy === "off"} disabled={busy !== undefined} className={STACKED}>
              {t("admin.anonymousStats.noticeTurnOff")}
            </Button>
            <Link
              href="/admin/settings/system#anonymous-stats"
              className="inline-flex min-h-10 items-center px-1 text-sm text-ink-soft underline decoration-line-2 underline-offset-4 hover:text-ink hover:decoration-ink max-sm:min-h-11 max-sm:justify-center max-sm:text-center"
            >
              {t("admin.anonymousStats.noticeDetails")}
            </Link>
          </div>
        )}
      </div>
    </aside>
  );
}
