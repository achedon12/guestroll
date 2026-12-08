"use client";

import { useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, Field, Input, PasswordInput, StatusMessage } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";
import type { MessageKey } from "@/lib/i18n/translate";
import { useUnsavedChanges } from "./UnsavedChanges";

/**
 * How this account may change its own sign-in address: confirmed by a link sent
 * to it (email set up), set at once (an owner, without email), not by itself
 * (an organizer without email: an owner sets it), or not at all (the demo).
 */
export type EmailMode = "confirm" | "direct" | "askOwner" | "locked";

export interface MeResponse {
  account: { email: string | null; pendingEmail: string | null };
  confirming: boolean;
}

/** What the API's refusals of a new address mean, for this form and the add-email prompt. */
export function emailChangeErrors(t: ReturnType<typeof useT>, details: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(details).map(([k, v]) => {
      if (k === "currentPassword" && v === "invalid") return [k, t("admin.profile.wrongPassword")];
      if (k === "sso") return ["email", t("admin.profile.ssoReauth")];
      if (k === "email" && v === "ask_owner") return [k, t("admin.profile.askOwner")];
      return [k, t(`admin.accounts.errors.${v}` as MessageKey)];
    }),
  );
}

interface ProfileFormProps {
  username: string;
  initialName: string;
  initialEmail: string | null;
  initialPending: string | null;
  /** False for an account created by single sign-on: it signs in again through its provider instead of typing a password. */
  passwordLogin: boolean;
  emailMode: EmailMode;
}

/**
 * The signed-in person's own name and email, which is also what they sign in
 * with: a new one asks for the current password (or a recent single sign-on)
 * and, with email set up, only counts once the link sent to it is opened.
 */
export function ProfileForm({ username, initialName, initialEmail, initialPending, passwordLogin, emailMode }: ProfileFormProps) {
  const t = useT();
  const [name, setName] = useState(initialName);
  const [email, setEmail] = useState(initialEmail ?? "");
  const [pending, setPending] = useState(initialPending);
  const [currentPassword, setCurrentPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState({ name: initialName, email: initialEmail ?? "" });
  useUnsavedChanges(name !== saved.name || email !== saved.email);
  const editable = emailMode === "confirm" || emailMode === "direct";
  const changing = editable && email.trim().toLowerCase() !== saved.email;

  async function send(body: Record<string, unknown>) {
    setBusy(true);
    setMessage(undefined);
    setErrors({});
    try {
      const res = await api<MeResponse>("/api/admin/me", { method: "PATCH", body });
      const stored = res.account.email ?? "";
      setEmail(stored);
      setSaved({ name, email: stored });
      setPending(res.account.pendingEmail);
      setCurrentPassword("");
      setMessage({ ok: true, text: res.confirming ? t("admin.profile.confirmSent", { email: res.account.pendingEmail ?? "" }) : t("common.saved") });
    } catch (err) {
      const details = err instanceof ApiError ? err.details : undefined;
      if (details && (details.email || details.currentPassword || details.name || details.sso)) setErrors(emailChangeErrors(t, details));
      else setMessage({ ok: false, text: errorText(t, err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void send({ name, ...(changing ? { email, ...(passwordLogin ? { currentPassword } : {}) } : {}) });
  }

  const emailHint = {
    confirm: t("admin.profile.emailHintConfirm"),
    direct: t("admin.profile.emailHint"),
    askOwner: t("admin.profile.askOwner"),
    locked: t("admin.profile.emailHint"),
  }[emailMode];

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-ink-muted">{saved.email ? t("admin.profile.signedInAs", { email: saved.email }) : t("admin.profile.signedInAsLegacy", { username })}</p>
      {pending && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sunken p-3 text-sm text-ink-soft">
          <span className="min-w-0 break-words">{t("admin.profile.pending", { email: pending })}</span>
          <button
            type="button"
            onClick={() => void send({ cancelPendingEmail: true })}
            disabled={busy}
            className="rounded-sm font-semibold text-ink underline underline-offset-2 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            {t("admin.profile.cancelPending")}
          </button>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
        <Field label={t("admin.accounts.name")} error={errors.name}>
          {(field) => <Input {...field} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />}
        </Field>
        <Field label={t("admin.accounts.email")} hint={emailHint} error={errors.email}>
          {(field) => (
            <Input
              {...field}
              type="email"
              name="email"
              inputMode="email"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              readOnly={!editable}
              className={editable ? undefined : "bg-sunken text-ink-soft"}
              required={editable}
            />
          )}
        </Field>
        {changing && (
          <div className="sm:col-span-2">
            {passwordLogin ? (
              <Field label={t("admin.profile.currentPassword")} hint={t("admin.profile.currentPasswordHint")} error={errors.currentPassword}>
                {(field) => (
                  <PasswordInput {...field} name="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" required />
                )}
              </Field>
            ) : (
              <p className="text-sm text-ink-muted">{t("admin.profile.ssoReauthHint")}</p>
            )}
          </div>
        )}
      </div>
      <div className="flex items-center justify-end gap-3">
        <StatusMessage message={message} />
        <Button type="submit" loading={busy}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}
