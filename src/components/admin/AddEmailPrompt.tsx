"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, Dialog, Field, Input, PasswordInput } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";
import type { MessageKey } from "@/lib/i18n/translate";

// Per tab: "Later" holds for this visit; the dialog comes back on the next one.
const LATER_KEY = "gr_add_email_later";

function skipped(): boolean {
  try {
    return sessionStorage.getItem(LATER_KEY) === "1";
  } catch {
    // Storage refused (private browsing): the dialog shows each time, still skippable.
    return false;
  }
}

/**
 * For an account made before sign-in moved to the email, which still signs in
 * with its username: a dialog after signing in (skippable, for this visit),
 * and a line under the navigation until it has an address.
 */
export function AddEmailPrompt({ username, sso }: { username: string; sso: boolean }) {
  const t = useT();
  const router = useRouter();
  const formId = useId();
  // The markup doesn't depend on it (Dialog opens in an effect): no hydration mismatch.
  const [open, setOpen] = useState(() => typeof window !== "undefined" && !skipped());
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  function later() {
    setOpen(false);
    try {
      sessionStorage.setItem(LATER_KEY, "1");
    } catch {
      // Nowhere to remember it: the dialog simply comes back.
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    try {
      await api("/api/admin/me", { method: "PATCH", body: { email, ...(sso ? {} : { currentPassword: password }) } });
      setOpen(false);
      router.refresh();
    } catch (err) {
      const details = err instanceof ApiError ? err.details : undefined;
      if (details?.email) setErrors({ email: t(`admin.accounts.errors.${details.email}` as MessageKey) });
      else if (details?.currentPassword) setErrors({ password: t(details.currentPassword === "invalid" ? "admin.profile.wrongPassword" : "admin.accounts.errors.required") });
      else setErrors({ form: errorText(t, err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="border-b border-line bg-accent/15 px-4 py-2 text-center text-sm text-pretty">
        {t("admin.addEmail.banner")}{" "}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="rounded-sm font-semibold underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          {t("admin.addEmail.action")}
        </button>
      </div>
      <Dialog
        open={open}
        onClose={later}
        title={t("admin.addEmail.title")}
        footer={
          <>
            <Button variant="secondary" onClick={later} disabled={busy}>
              {t("admin.addEmail.later")}
            </Button>
            <Button type="submit" form={formId} loading={busy}>
              {t("admin.addEmail.save")}
            </Button>
          </>
        }
      >
        <p>{t("admin.addEmail.body", { username })}</p>
        <form id={formId} onSubmit={submit} className="space-y-4 pt-1">
          <Field label={t("admin.loginEmail")} error={errors.email}>
            {(field) => (
              <Input
                {...field}
                type="email"
                name="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoFocus
              />
            )}
          </Field>
          {!sso && (
            <Field label={t("admin.profile.currentPassword")} hint={t("admin.profile.currentPasswordHint")} error={errors.password}>
              {(field) => <PasswordInput {...field} name="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />}
            </Field>
          )}
          {errors.form && (
            <p role="alert" className="text-sm text-danger">
              {errors.form}
            </p>
          )}
        </form>
      </Dialog>
    </>
  );
}
