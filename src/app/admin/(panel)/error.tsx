"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, Card } from "@/components/ui";

/**
 * A page of the panel that threw while rendering. The nav stays, so the rest of
 * the admin is one click away. The digest ties this to the server log; the
 * message itself stays there (it can hold paths or data).
 */
export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const t = useT();
  const router = useRouter();
  useEffect(() => {
    console.error("admin page error", error.digest ?? "");
  }, [error.digest]);
  // The error came from the server render: fetch the page again, then clear the boundary.
  const retry = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });
  return (
    <Card role="alert" className="mx-auto max-w-lg space-y-3 text-center">
      <h1 className="font-display text-2xl">{t("admin.routeError.title")}</h1>
      <p className="text-sm text-ink-muted">{t("admin.routeError.body")}</p>
      {error.digest && <p className="text-xs text-ink-muted tabular-nums">{t("admin.routeError.reference", { digest: error.digest })}</p>}
      <Button onClick={retry}>{t("admin.routeError.retry")}</Button>
    </Card>
  );
}
