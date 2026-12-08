"use client";

import { useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, Field, Input, PasswordInput, StatusMessage } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";
import type { MessageKey } from "@/lib/i18n/translate";
import { useUnsavedChanges } from "./UnsavedChanges";

interface ProfileFormProps {
  username: string;
  initialName: string;
  initialEmail: string | null;
  /** Linked to single sign-on: signs in through the provider, no password asked to change the email. */
  sso: boolean;
  /** The demo's shared account: its address stays. */
  emailLocked: boolean;
}

/**
 * The signed-in person's own name and email, which is also what they sign in
 * with: changing it asks for the current password.
 */
export function ProfileForm({ username, initialName, initialEmail, sso, emailLocked }: ProfileFormProps) {
  const t = useT();
  const [name, setName] = useState(initialName);
  const [email, setEmail] = useState(initialEmail ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState({ name: initialName, email: initialEmail ?? "" });
  useUnsavedChanges(name !== saved.name || email !== saved.email);
  const askPassword = !sso && !emailLocked && email.trim().toLowerCase() !== saved.email;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(undefined);
    setErrors({});
    try {
      const body = { name, ...(emailLocked ? {} : { email }), ...(askPassword ? { currentPassword } : {}) };
      const res = await api<{ account: { email: string | null } }>("/api/admin/me", { method: "PATCH", body });
      const stored = res.account.email ?? "";
      setEmail(stored);
      setSaved({ name, email: stored });
      setCurrentPassword("");
      setMessage({ ok: true, text: t("common.saved") });
    } catch (err) {
      const details = err instanceof ApiError ? err.details : undefined;
      if (details?.email || details?.currentPassword || details?.name) {
        setErrors(
          Object.fromEntries(
            Object.entries(details).map(([k, v]) => [k, k === "currentPassword" && v === "invalid" ? t("admin.profile.wrongPassword") : t(`admin.accounts.errors.${v}` as MessageKey)]),
          ),
        );
      } else setMessage({ ok: false, text: errorText(t, err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-sm text-ink-muted">{saved.email ? t("admin.profile.signedInAs", { email: saved.email }) : t("admin.profile.signedInAsLegacy", { username })}</p>
      <div className="grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
        <Field label={t("admin.accounts.name")} error={errors.name}>
          {(field) => <Input {...field} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />}
        </Field>
        <Field label={t("admin.accounts.email")} hint={t("admin.profile.emailHint")} error={errors.email}>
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
              readOnly={emailLocked}
              required
            />
          )}
        </Field>
        {askPassword && (
          <div className="sm:col-span-2">
            <Field label={t("admin.profile.currentPassword")} hint={t("admin.profile.currentPasswordHint")} error={errors.currentPassword}>
              {(field) => (
                <PasswordInput {...field} name="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} autoComplete="current-password" required />
              )}
            </Field>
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
