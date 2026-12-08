"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Button } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";

/** One button: the link only shows the page, so a mail scanner opening it confirms nothing. */
export function ConfirmEmailForm({ token }: { token: string }) {
  const t = useT();
  const [done, setDone] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      const { email } = await api<{ email: string }>(`/api/admin/confirm-email/${token}`, { body: {} });
      setDone(email);
    } catch (err) {
      const details = err instanceof ApiError ? err.details : undefined;
      if (details?.email === "taken") setError(t("admin.confirmEmail.taken"));
      else setError(err instanceof ApiError && err.code === "not_found" ? t("admin.confirmEmail.invalid") : errorText(t, err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-5">
        <p role="status" className="text-sm font-medium text-ok">
          {t("admin.confirmEmail.done", { email: done })}
        </p>
        <Link href="/admin" className="block text-center text-sm font-semibold underline underline-offset-2 hover:text-ink-soft">
          {t("admin.confirmEmail.open")}
        </Link>
      </div>
    );
  }
  return (
    <form onSubmit={submit} className="space-y-5">
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" loading={busy} className="w-full">
        {t("admin.confirmEmail.submit")}
      </Button>
    </form>
  );
}
