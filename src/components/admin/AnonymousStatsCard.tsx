"use client";

import { ChartColumn } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { ADMIN_FOOTER_ID } from "@/components/admin/AdminFooter";
import { useT } from "@/components/I18nProvider";
import { Button, cn, StatusMessage } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";

/**
 * The dashboard's one-time suggestion to share anonymous statistics
 * (`statsSuggestionAllowed` decided on the server). In the flow of the page,
 * at its end: no popup, nothing above it moves. Either answer is stored on
 * the server, so it never shows again, in any browser.
 */
export function AnonymousStatsCard({ className }: { className?: string }) {
  const t = useT();
  const titleId = useId();
  const [state, setState] = useState<"asking" | "on" | "gone">("asking");
  const [busy, setBusy] = useState<"on" | "off">();
  const [error, setError] = useState<string>();

  async function answer(share: boolean) {
    setBusy(share ? "on" : "off");
    setError(undefined);
    try {
      if (share) await api("/api/admin/anonymous-stats", { method: "PUT", body: { enabled: true } });
      else await api("/api/admin/anonymous-stats/dismiss", { method: "POST" });
      setState(share ? "on" : "gone");
      if (!share) document.getElementById(ADMIN_FOOTER_ID)?.focus({ preventScroll: true });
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
          <h2 id={titleId} className="text-[17px] font-semibold text-ink">
            {t("admin.anonymousStats.cardTitle")}
          </h2>
          {state === "on" ? (
            <p role="status" className="max-w-prose text-sm text-pretty text-ink-muted">
              {t("admin.anonymousStats.cardThanks")}
            </p>
          ) : (
            <p className="max-w-prose text-sm text-pretty text-ink-muted">{t("admin.anonymousStats.cardBody")}</p>
          )}
        </div>
        {state === "asking" && (
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => answer(true)} loading={busy === "on"} disabled={busy !== undefined}>
              {t("admin.anonymousStats.share")}
            </Button>
            <Button variant="ghost" onClick={() => answer(false)} loading={busy === "off"} disabled={busy !== undefined}>
              {t("admin.anonymousStats.noThanks")}
            </Button>
            <Link
              href="/admin/settings/system#anonymous-stats"
              className="inline-flex min-h-10 items-center px-1 text-sm text-ink-soft underline decoration-line-2 underline-offset-4 hover:text-ink hover:decoration-ink max-sm:min-h-11"
            >
              {t("admin.anonymousStats.cardDetails")}
            </Link>
          </div>
        )}
        <StatusMessage message={error ? { ok: false, text: error } : undefined} />
      </div>
    </aside>
  );
}
