"use client";

import { RotateCcw, Send } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Badge, Button, Field, Input, StatusMessage, Switch, PasswordInput } from "@/components/ui";
import { SettingsSection } from "./settings/SettingsSection";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";
import type { MessageKey } from "@/lib/i18n/translate";
import type { OutboxSummary } from "@/lib/mail/outbox";
import type { AlertSettings } from "@/lib/mail/settings";
import { useUnsavedChanges } from "./UnsavedChanges";
import { useReportError } from "./useAction";

interface MailState {
  smtp: { source: "env" | "admin" | "none"; host: string; port: number; secure: boolean; user: string; from: string; hasPassword: boolean };
  adminEmail: string;
  adminEmailFromEnv: boolean;
  alerts: AlertSettings;
  outbox: OutboxSummary;
}

const ALERTS: { key: keyof AlertSettings; label: MessageKey }[] = [
  { key: "pendingPhotos", label: "admin.mail.alertPending" },
  { key: "eventEnded", label: "admin.mail.alertEnded" },
  { key: "failedLogins", label: "admin.mail.alertLogins" },
  { key: "storage", label: "admin.mail.alertStorage" },
];

// What the form edits (the alerts save on their own).
const editable = (s: MailState) => JSON.stringify({ smtp: s.smtp, adminEmail: s.adminEmail });

/** SMTP connection, alert recipient and choices, and the outgoing queue. */
export function MailSettings({ locale, initial }: { locale: string; initial: MailState }) {
  const t = useT();
  const report = useReportError();
  const [state, setState] = useState<MailState>(initial);
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState<"save" | "test" | "retry" | null>(null);
  const [saved, setSaved] = useState(() => editable(initial));
  useUnsavedChanges(password !== "" || editable(state) !== saved);

  // After a change (the outbox moves, a saved field normalizes): the page's data again.
  const load = useCallback(
    () =>
      api<MailState>("/api/admin/mail")
        .then((next) => {
          setState(next);
          setSaved(editable(next));
        })
        .catch(report),
    [report],
  );
  const fieldError = (key: string) => (errors[key] ? t(key === "password" ? "admin.mail.passwordAgain" : "errors.invalidField") : undefined);
  const fromEnv = state.smtp.source === "env";
  const setSmtp = <K extends keyof MailState["smtp"]>(key: K, value: MailState["smtp"][K]) =>
    setState((s) => ({ ...s, smtp: { ...s.smtp, [key]: value } }));

  async function save(e?: FormEvent, alerts = state!.alerts) {
    e?.preventDefault();
    setBusy("save");
    setErrors({});
    setMessage(undefined);
    try {
      await api("/api/admin/mail", {
        method: "PUT",
        body: {
          ...(fromEnv ? {} : { smtp: { ...state!.smtp, password } }),
          ...(state!.adminEmailFromEnv ? {} : { adminEmail: state!.adminEmail }),
          alerts,
        },
      });
      setPassword("");
      setMessage({ ok: true, text: t("common.saved") });
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.details) setErrors(err.details);
      setMessage({ ok: false, text: errorText(t, err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(null);
    }
  }

  async function sendTest() {
    setBusy("test");
    setMessage(undefined);
    const res = await fetch("/api/admin/mail/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) }).catch(() => null);
    const data = res ? ((await res.json().catch(() => ({}))) as { ok?: boolean; to?: string; message?: string; error?: string }) : { error: "offline" };
    setMessage(
      data.ok
        ? { ok: true, text: t("admin.mail.testSent", { to: data.to ?? "" }) }
        : { ok: false, text: data.message ? t("admin.mail.testFailed", { message: data.message }) : errorText(t, data.error) },
    );
    setBusy(null);
    await load();
  }

  async function retry() {
    setBusy("retry");
    await api("/api/admin/mail/retry", { method: "POST" }).catch(report);
    setBusy(null);
    await load();
  }

  const time = (ms: number) => new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(new Date(ms));

  return (
    <>
    <SettingsSection id="email" title={t("admin.mail.title")} description={t("admin.mail.hint")}>
      <form onSubmit={save} className="space-y-5">
        {fromEnv ? (
          <p className="rounded-lg bg-sunken p-3 text-sm text-ink-soft">{t("admin.mail.fromEnv")}</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
            <Field label={t("admin.mail.host")} error={fieldError("host")}>
              {(field) => <Input {...field} value={state.smtp.host} onChange={(e) => setSmtp("host", e.target.value)} placeholder="smtp.example.com" autoComplete="off" />}
            </Field>
            <Field label={t("admin.mail.port")} error={fieldError("port")}>
              {(field) => <Input {...field} type="number" min={1} max={65535} value={state.smtp.port} onChange={(e) => setSmtp("port", Number(e.target.value))} />}
            </Field>
            <Field label={t("admin.mail.user")}>
              {(field) => <Input {...field} value={state.smtp.user} onChange={(e) => setSmtp("user", e.target.value)} autoComplete="off" />}
            </Field>
            <Field label={t("admin.mail.password")} hint={state.smtp.hasPassword ? t("admin.mail.passwordKept") : undefined} error={fieldError("password")}>
              {(field) => (
                <PasswordInput
                  {...field}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={state.smtp.hasPassword ? "••••••••" : ""}
                  autoComplete="new-password"
                />
              )}
            </Field>
            <div className="sm:col-span-2">
              <Field label={t("admin.mail.from")} error={fieldError("from")}>
                {(field) => <Input {...field} value={state.smtp.from} onChange={(e) => setSmtp("from", e.target.value)} placeholder="Guestroll <photos@example.com>" />}
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Switch label={t("admin.mail.secure")} checked={state.smtp.secure} onChange={(v) => setSmtp("secure", v)} />
            </div>
          </div>
        )}

        <Field label={t("admin.mail.adminEmail")} hint={state.adminEmailFromEnv ? t("admin.mail.adminEmailFromEnv") : undefined} error={fieldError("adminEmail")}>
          {(field) => (
            <Input
              {...field}
              type="email"
              value={state.adminEmail}
              disabled={state.adminEmailFromEnv}
              onChange={(e) => setState({ ...state, adminEmail: e.target.value })}
              placeholder={t("admin.emailPlaceholder")}
            />
          )}
        </Field>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <StatusMessage message={message} />
          <Button variant="secondary" onClick={sendTest} loading={busy === "test"} disabled={state.smtp.source === "none"}>
            <Send className="size-4" aria-hidden />
            {t("admin.mail.test")}
          </Button>
          <Button type="submit" loading={busy === "save"}>
            {t("admin.mail.save")}
          </Button>
        </div>
      </form>

    </SettingsSection>

    <SettingsSection id="alerts" title={t("admin.mail.alerts")} description={t("admin.mail.alertsHint")}>
        {ALERTS.map(({ key, label }) => (
          <Switch
            key={key}
            label={t(label)}
            checked={state.alerts[key]}
            onChange={(v) => {
              const alerts = { ...state.alerts, [key]: v };
              setState({ ...state, alerts });
              void save(undefined, alerts);
            }}
          />
        ))}
    </SettingsSection>

    <SettingsSection title={t("admin.mail.queue")} description={t("admin.mail.queueHint")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            {state.outbox.pending > 0 && <Badge>{t("admin.mail.pending", { n: state.outbox.pending })}</Badge>}
            {state.outbox.failed > 0 && (
              <>
                <Badge tone="danger">{t("admin.mail.failed", { n: state.outbox.failed })}</Badge>
                <Button size="sm" variant="ghost" onClick={retry} loading={busy === "retry"}>
                  <RotateCcw className="size-4" aria-hidden />
                  {t("admin.mail.retry")}
                </Button>
              </>
            )}
          </span>
        </div>
        {state.smtp.source === "none" && <p className="text-sm text-ink-muted">{t("admin.mail.notConfigured")}</p>}
        {state.outbox.recent.length === 0 ? (
          <p className="text-sm text-ink-muted">{t("admin.mail.queueEmpty")}</p>
        ) : (
          <ul role="list" className="divide-y divide-line rounded-lg text-sm ring-1 ring-line">
            {state.outbox.recent.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3">
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium">{m.subject}</span>
                  <span className="text-ink-muted"> {m.to}</span>
                </span>
                <span className="tabular-nums text-ink-muted">{time(m.sentAt ?? m.createdAt)}</span>
                <Badge tone={m.status === "sent" ? "ok" : m.status === "failed" ? "danger" : "neutral"}>{t(`admin.mail.status.${m.status}`)}</Badge>
                {m.lastError && m.status !== "sent" && <span className="w-full truncate text-xs text-danger">{m.lastError}</span>}
              </li>
            ))}
          </ul>
        )}
    </SettingsSection>
    </>
  );
}
