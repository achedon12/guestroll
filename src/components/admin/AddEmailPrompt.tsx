"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, Dialog, Field, Input, PasswordInput } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";
import { emailChangeErrors, type EmailMode, type MeResponse } from "./ProfileForm";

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

interface AddEmailPromptProps {
  username: string;
  passwordLogin: boolean;
  emailMode: EmailMode;
  /** An address already asked for, waiting for its link to be opened. */
  pending: string | null;
}

/**
 * For an account made before sign-in moved to the email, which still signs in
 * with its username: a dialog after signing in (skippable, for this visit),
 * and a line under the navigation until it has an address. The address
 * follows the rules of the account page: confirmed by a link sent to it when
 * email is set up; otherwise set at once by an owner, or asked of an owner.
 */
export function AddEmailPrompt({ username, passwordLogin, emailMode, pending }: AddEmailPromptProps) {
  const t = useT();
  const router = useRouter();
  const formId = useId();
  // The markup doesn't depend on it (Dialog opens in an effect): no hydration mismatch.
  const [open, setOpen] = useState(() => typeof window !== "undefined" && !pending && !skipped());
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string>();
  const canSet = emailMode === "confirm" || emailMode === "direct";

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
      const res = await api<MeResponse>("/api/admin/me", { method: "PATCH", body: { email, ...(passwordLogin ? { currentPassword: password } : {}) } });
      if (res.confirming) setSent(res.account.pendingEmail ?? email);
      else setOpen(false);
      router.refresh();
    } catch (err) {
      const details = err instanceof ApiError ? err.details : undefined;
      if (details && (details.email || details.currentPassword || details.sso)) setErrors(emailChangeErrors(t, details));
      else setErrors({ form: errorText(t, err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(false);
    }
  }

  const footer = sent || !canSet ? (
    <Button variant="secondary" onClick={later}>
      {t("admin.addEmail.close")}
    </Button>
  ) : (
    <>
      <Button variant="secondary" onClick={later} disabled={busy}>
        {t("admin.addEmail.later")}
      </Button>
      <Button type="submit" form={formId} loading={busy}>
        {t(emailMode === "confirm" ? "admin.addEmail.send" : "admin.addEmail.save")}
      </Button>
    </>
  );

  return (
    <>
      <div className="border-b border-line bg-accent/15 px-(--admin-gutter) py-2 text-center text-sm text-pretty break-words">
        {pending ? t("admin.addEmail.bannerPending", { email: pending }) : t("admin.addEmail.banner")}{" "}
        <button
          type="button"
          onClick={() => {
            setSent(undefined);
            setOpen(true);
          }}
          className="rounded-sm font-semibold underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          {t(pending ? "admin.addEmail.actionAgain" : "admin.addEmail.action")}
        </button>
      </div>
      <Dialog open={open} onClose={later} title={t("admin.addEmail.title")} footer={footer}>
        <p>{t("admin.addEmail.body", { username })}</p>
        {sent ? (
          <p role="status" className="pt-1 font-medium text-ok">
            {t("admin.profile.confirmSent", { email: sent })}
          </p>
        ) : !canSet ? (
          <p className="pt-1">{t("admin.profile.askOwner")}</p>
        ) : (
          <form id={formId} onSubmit={submit} className="space-y-4 pt-1">
            <Field label={t("admin.loginEmail")} hint={emailMode === "confirm" ? t("admin.profile.emailHintConfirm") : undefined} error={errors.email}>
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
            {passwordLogin ? (
              <Field label={t("admin.profile.currentPassword")} hint={t("admin.profile.currentPasswordHint")} error={errors.currentPassword}>
                {(field) => <PasswordInput {...field} name="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />}
              </Field>
            ) : (
              <p className="text-sm text-ink-muted">{t("admin.profile.ssoReauthHint")}</p>
            )}
            {errors.form && (
              <p role="alert" className="text-sm text-danger">
                {errors.form}
              </p>
            )}
          </form>
        )}
      </Dialog>
    </>
  );
}
