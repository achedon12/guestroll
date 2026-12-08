"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, Field, Input, PasswordInput } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";

/**
 * Email and password, then a code from the authenticator app when the account
 * has one. An account without an email yet (made before sign-in moved to the
 * email) types its username in the same field.
 */
export function LoginForm({ demo, initialStep = "password" }: { demo?: { email: string; password: string }; initialStep?: "password" | "code" }) {
  const t = useT();
  const router = useRouter();
  // "code" when coming back from the identity provider with an account that has two-step verification.
  const [step, setStep] = useState<"password" | "code">(initialStep);
  const [email, setEmail] = useState(demo?.email ?? "");
  const [password, setPassword] = useState(demo?.password ?? "");
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState<string>();
  const [missing, setMissing] = useState<"email" | "password">();
  const [busy, setBusy] = useState(false);

  function done() {
    router.replace("/admin");
    router.refresh();
  }

  async function submitPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(undefined);
    const empty = !email.trim() ? "email" : !password ? "password" : undefined;
    setMissing(empty);
    if (empty) {
      (e.currentTarget.elements.namedItem(empty) as HTMLInputElement | null)?.focus();
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ ok: boolean; codeRequired?: boolean }>("/api/admin/login", { body: { email, password } });
      if (res.codeRequired) {
        setStep("code");
        setBusy(false);
        return;
      }
      done();
    } catch (err) {
      const reason = err instanceof ApiError ? err.code : undefined;
      // One sentence whether the address exists or not.
      setError(reason === "unauthorized" ? t("admin.loginFailed") : errorText(t, reason));
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api("/api/admin/login/code", { body: { code } });
      done();
    } catch (err) {
      if (err instanceof ApiError && err.details?.code === "expired") {
        setStep("password");
        setError(t("admin.twoFactor.expired"));
      } else setError(err instanceof ApiError && err.code === "rate_limited" ? errorText(t, err.code) : t("admin.twoFactor.wrongCode"));
      setBusy(false);
    }
  }

  if (step === "code") {
    return (
      <form onSubmit={submitCode} className="space-y-5">
        <p className="text-[15px] text-ink-soft">{t(recovery ? "admin.twoFactor.recoveryHint" : "admin.twoFactor.codeHint")}</p>
        <Field label={t(recovery ? "admin.twoFactor.recoveryCode" : "admin.twoFactor.code")} error={error}>
          {(field) => (
            <Input
              {...field}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode={recovery ? "text" : "numeric"}
              autoComplete="one-time-code"
              pattern={recovery ? undefined : "[0-9 ]{6,7}"}
              maxLength={recovery ? 12 : 7}
              className="text-lg tracking-[0.3em] tabular-nums"
              required
              autoFocus
            />
          )}
        </Field>
        <Button type="submit" size="lg" loading={busy} className="w-full">
          {t("admin.signIn")}
        </Button>
        <button
          type="button"
          onClick={() => {
            setRecovery(!recovery);
            setCode("");
            setError(undefined);
          }}
          className="w-full text-center text-sm text-ink-muted underline underline-offset-2 hover:text-ink"
        >
          {t(recovery ? "admin.twoFactor.useApp" : "admin.twoFactor.useRecovery")}
        </button>
      </form>
    );
  }

  // noValidate: an email field (keyboard, autofill), but an account without an
  // email yet types its username in it, which the browser would refuse.
  // Empty fields are checked in submitPassword instead.
  return (
    <form onSubmit={submitPassword} noValidate className="space-y-5">
      <Field
        label={t("admin.loginEmail")}
        hint={t("admin.loginLegacyHint")}
        error={missing === "email" ? t("admin.loginEmailMissing") : undefined}
      >
        {(field) => (
          <Input
            {...field}
            type="email"
            name="email"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
          />
        )}
      </Field>
      <Field label={t("admin.password")} error={missing === "password" ? t("admin.loginPasswordMissing") : undefined}>
        {(field) => (
          <PasswordInput {...field} name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        )}
      </Field>
      {/* About both fields, so under neither; announced when it appears. */}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" loading={busy} className="w-full">
        {t("admin.signIn")}
      </Button>
    </form>
  );
}
