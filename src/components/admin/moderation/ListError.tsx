"use client";

import { RotateCw } from "lucide-react";
import { useT } from "@/components/I18nProvider";
import { Button } from "@/components/ui";
import { errorText } from "@/lib/i18n/errors";

/** A list that couldn't load: what happened, why, and a way to try again. Never the empty state. */
export function ListError({ message, code, onRetry }: { message: string; code?: string; onRetry: () => void }) {
  const t = useT();
  return (
    <div role="alert" className="flex flex-wrap items-center justify-center gap-3 rounded-xl px-4 py-10 text-center ring-1 ring-line">
      <p className="text-[15px] text-ink">
        {message} <span className="text-ink-muted">{errorText(t, code)}</span>
      </p>
      <Button size="sm" variant="secondary" onClick={onRetry}>
        <RotateCw className="size-4" aria-hidden />
        {t("common.retry")}
      </Button>
    </div>
  );
}
