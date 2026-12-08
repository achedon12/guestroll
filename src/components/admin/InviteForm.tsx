"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, Field, Input, PasswordInput } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";

/** The invited person picks a password (and a display name) and is signed in. They sign in with the invited address. */
export function InviteForm({ token, email }: { token: string; email: string }) {
  const t = useT();
  const router = useRouter();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrors({});
    setError(undefined);
    if (password !== confirm) return setErrors({ confirm: t("admin.invite.mismatch") });
    setBusy(true);
    try {
      await api(`/api/admin/invite/${token}`, { body: { name, password } });
      router.replace("/admin");
      router.refresh();
    } catch (err) {
      const details = err instanceof ApiError ? err.details : undefined;
      if (details?.email === "taken") setError(t("admin.invite.taken"));
      else if (details?.password) setErrors({ password: t("admin.invite.passwordRule") });
      else setError(err instanceof ApiError && err.code === "not_found" ? t("admin.invite.invalid") : errorText(t, err instanceof ApiError ? err.code : undefined));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      {/* Read-only, but a real field: password managers save the new password under this address. */}
      <Field label={t("admin.loginEmail")} hint={t("admin.invite.emailHint")}>
        {(field) => <Input {...field} type="email" name="email" value={email} readOnly autoComplete="username" className="bg-sunken text-ink-soft" />}
      </Field>
      <Field label={t("admin.accounts.name")}>
        {(field) => <Input {...field} name="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} />}
      </Field>
      <Field label={t("admin.password")} hint={t("admin.invite.passwordRule")} error={errors.password}>
        {(field) => <PasswordInput {...field} name="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={10} required />}
      </Field>
      <Field label={t("admin.invite.confirm")} error={errors.confirm}>
        {(field) => <PasswordInput {...field} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />}
      </Field>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" loading={busy} className="w-full">
        {t("admin.invite.submit")}
      </Button>
    </form>
  );
}
