"use client";

import { Flag } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, Card, CardTitle, useConfirm } from "@/components/ui";
import { api } from "@/lib/client/api";
import { CopyField } from "./CopyField";
import { useAction } from "./useAction";

interface EndResult {
  summaryQueued: boolean;
  galleryRecipients: number;
  galleryPassword: string | null;
}

/** Ends the event on demand: closes uploads and runs the end-of-event emails once. */
export function EndEventCard({ eventId, endedAt, purgeAt, locale }: { eventId: string; endedAt: number | null; purgeAt: number | null; locale: string }) {
  const t = useT();
  const router = useRouter();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const [result, setResult] = useState<EndResult | null>(null);
  // The button goes away once the event has ended: focus goes to what it did
  // (the result, and the gallery password shown only this once), kept in view.
  const [ended, setEnded] = useState(false);
  const outcome = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ended || !endedAt) return;
    const target = outcome.current?.querySelector<HTMLElement>("[data-end-result]") ?? outcome.current;
    if (!target) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
    target.focus({ preventScroll: true });
  }, [ended, endedAt]);

  async function end() {
    const ok = await confirm({ title: t("admin.end.confirmTitle"), body: t("admin.end.confirmBody"), confirmLabel: t("admin.end.button"), tone: "danger" });
    if (!ok) return;
    const res = await run(() => api<{ result: EndResult | null }>(`/api/admin/events/${eventId}/end`, { method: "POST" }));
    if (!res.ok) return;
    setResult(res.value.result);
    setEnded(true);
    router.refresh();
  }

  return (
    <Card className="flex flex-wrap items-center justify-between gap-4">
      <div ref={outcome} tabIndex={-1} className="min-w-0 space-y-1 focus:outline-none">
        <CardTitle as="h3" className="flex items-center gap-2">
          <Flag className="size-4" aria-hidden />
          {t("admin.end.title")}
        </CardTitle>
        {endedAt ? (
          <p className="text-sm text-ink-muted">
            {t("admin.end.done", { date: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(endedAt)) })}
            {purgeAt && <span className="block font-medium text-danger">{t("admin.end.purgeAt", { date: new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date(purgeAt)) })}</span>}
          </p>
        ) : (
          <p className="max-w-prose text-sm text-ink-muted">{t("admin.end.hint")}</p>
        )}
        {result && (
          <p role="status" data-end-result tabIndex={-1} className="text-sm font-medium text-ok focus:outline-none">
            {t("admin.end.result", { summary: result.summaryQueued ? t("admin.end.queued") : t("admin.end.skipped"), count: result.galleryRecipients })}
          </p>
        )}
        {result?.galleryPassword && (
          <div className="space-y-1.5 pt-1">
            <p className="text-sm">{t("admin.end.password")}</p>
            <CopyField value={result.galleryPassword} />
          </div>
        )}
      </div>
      {!endedAt && (
        // `!`: the base class's nowrap and fixed height win otherwise, and a long label leaves the card at 320 px.
        <Button variant="secondary" onClick={end} loading={pending} className="h-auto! min-h-10 max-w-full py-2 whitespace-normal!">
          {t("admin.end.button")}
        </Button>
      )}
    </Card>
  );
}
