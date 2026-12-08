"use client";

import { useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, Field, Input, Select, StatusMessage, Switch } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { ANALYTICS_PROVIDERS, ANALYTICS_SCOPES, type AnalyticsErrors, type AnalyticsProvider, type AnalyticsScope } from "@/lib/analytics/settings";
import { errorText } from "@/lib/i18n/errors";
import type { MessageKey } from "@/lib/i18n/translate";
import { SettingsSection } from "./settings/SettingsSection";
import { useUnsavedChanges } from "./UnsavedChanges";

export interface AnalyticsFormState {
  source: "env" | "admin" | "none";
  provider: AnalyticsProvider | "none";
  url: string;
  siteId: string;
  scope: AnalyticsScope[];
}

const PLACEHOLDERS: Record<AnalyticsProvider, string> = { matomo: "1", plausible: "photos.example.com", umami: "4f1d9a3e-0c2b-4d7a-9e51-8a6b2c3d4e5f" };

const editable = (s: AnalyticsFormState) => JSON.stringify([s.provider, s.url, s.siteId, s.scope]);

/** Settings → System: the instance's own Matomo, Plausible or Umami, off by default. */
export function AnalyticsSettings({ initial }: { initial: AnalyticsFormState }) {
  const t = useT();
  const [state, setState] = useState(initial);
  const [saved, setSaved] = useState(() => editable(initial));
  const [errors, setErrors] = useState<AnalyticsErrors>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  useUnsavedChanges(editable(state) !== saved);
  const fromEnv = state.source === "env";
  const provider = state.provider === "none" ? null : state.provider;

  function fieldError(field: keyof AnalyticsErrors): string | undefined {
    const code = errors[field];
    if (!code) return undefined;
    if (field === "siteId" && provider && code === "invalid") return t(`admin.analytics.errors.siteId.${provider}`);
    return t(`admin.analytics.errors.${field}.${code}` as MessageKey);
  }

  function toggleScope(scope: AnalyticsScope, on: boolean) {
    setState((s) => ({ ...s, scope: ANALYTICS_SCOPES.filter((name) => (name === scope ? on : s.scope.includes(name))) }));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setMessage(undefined);
    try {
      const next = await api<AnalyticsFormState>("/api/admin/analytics", {
        method: "PUT",
        body: { provider: state.provider, url: state.url, siteId: state.siteId, scope: state.scope },
      });
      setState(next);
      setSaved(editable(next));
      setMessage({ ok: true, text: t("common.saved") });
    } catch (err) {
      const details = err instanceof ApiError ? err.details : undefined;
      // Set by the environment since this page loaded (a restart, another tab).
      if (details?.analytics === "env") setMessage({ ok: false, text: t("admin.analytics.fromEnv") });
      else {
        if (details) setErrors(details as AnalyticsErrors);
        setMessage({ ok: false, text: details ? t("admin.analytics.errors.form") : errorText(t, err instanceof ApiError ? err.code : undefined) });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsSection id="analytics" title={t("admin.analytics.title")} description={t("admin.analytics.lead")}>
      <form onSubmit={save} className="space-y-5" noValidate>
        {fromEnv && <p className="rounded-lg bg-sunken p-3 text-sm text-ink-soft">{t("admin.analytics.fromEnv")}</p>}
        <Field label={t("admin.analytics.provider")} error={fieldError("provider")}>
          {(field) => (
            <Select {...field} value={state.provider} disabled={fromEnv} onChange={(e) => setState({ ...state, provider: e.target.value as AnalyticsFormState["provider"] })}>
              <option value="none">{t("admin.analytics.none")}</option>
              {ANALYTICS_PROVIDERS.map((name) => (
                <option key={name} value={name}>
                  {t(`admin.analytics.providers.${name}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>

        {provider && (
          <>
            <Field label={t("admin.analytics.url")} hint={t("admin.analytics.urlHint")} error={fieldError("url")}>
              {(field) => (
                <Input
                  {...field}
                  type="url"
                  inputMode="url"
                  value={state.url}
                  disabled={fromEnv}
                  onChange={(e) => setState({ ...state, url: e.target.value })}
                  placeholder="https://stats.example.com"
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </Field>
            <Field label={t(`admin.analytics.siteId.${provider}`)} hint={t(`admin.analytics.siteIdHint.${provider}`)} error={fieldError("siteId")}>
              {(field) => (
                <Input
                  {...field}
                  value={state.siteId}
                  disabled={fromEnv}
                  onChange={(e) => setState({ ...state, siteId: e.target.value })}
                  placeholder={PLACEHOLDERS[provider]}
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </Field>
            <fieldset className="space-y-3">
              <legend className="mb-2 text-sm font-medium text-ink">{t("admin.analytics.scope")}</legend>
              {ANALYTICS_SCOPES.map((scope) => (
                <Switch
                  key={scope}
                  label={t(`admin.analytics.scopes.${scope}`)}
                  hint={t(`admin.analytics.scopeHints.${scope}`)}
                  checked={state.scope.includes(scope)}
                  disabled={fromEnv}
                  onChange={(on) => toggleScope(scope, on)}
                />
              ))}
              {errors.scope && <p className="text-xs text-danger">{fieldError("scope")}</p>}
            </fieldset>
          </>
        )}

        <p className="text-sm text-ink-muted">{t("admin.analytics.sent")}</p>
        {provider && <p className="text-sm text-ink-muted">{t("admin.analytics.test")}</p>}

        {!fromEnv && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            <StatusMessage message={message} />
            <Button type="submit" loading={busy}>
              {t("admin.analytics.save")}
            </Button>
          </div>
        )}
      </form>
    </SettingsSection>
  );
}
