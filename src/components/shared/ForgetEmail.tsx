"use client";

import { MailX } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Button } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";

/**
 * Deletes the address a guest left for an event, from the link in their email.
 * A real form: it works before (or without) JavaScript, the server answering
 * with a redirect back here; with it, the page updates in place.
 */
export function ForgetEmail({ token, event, stored, refused }: { token: string; event: string | null; stored: boolean; refused: boolean }) {
  const t = useT();
  const [done, setDone] = useState(!stored);
  const [busy, setBusy] = useState(false);
  // `refused`: the server turned the plain form's post down and sent the guest back here.
  const [error, setError] = useState<string | undefined>(refused ? t("unsubscribe.refused") : undefined);

  async function forget(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api(`/api/unsubscribe/${token}`, { method: "POST" });
      setDone(true);
    } catch (err) {
      setError(errorText(t, err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="forget-title" className="space-y-4">
      <h1 id="forget-title" className="flex items-center gap-2.5 text-3xl font-bold tracking-tight text-balance">
        <MailX className="size-7 shrink-0" aria-hidden />
        {t("unsubscribe.title")}
      </h1>
      {done ? (
        <p role="status" className="text-[15px] text-pretty text-ink-soft">
          {t("unsubscribe.done")}
        </p>
      ) : (
        <form method="post" action={`/api/unsubscribe/${token}`} onSubmit={forget} className="space-y-4">
          <p className="text-[15px] text-pretty text-ink-soft">{event ? t("unsubscribe.hint", { event }) : t("unsubscribe.hintNoEvent")}</p>
          <Button type="submit" size="lg" variant="danger" loading={busy}>
            {t("unsubscribe.button")}
          </Button>
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
