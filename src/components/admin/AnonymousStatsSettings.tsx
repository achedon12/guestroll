"use client";

import { useState } from "react";
import { useT } from "@/components/I18nProvider";
import { StatusMessage, Switch } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import type { StatsFormState } from "@/lib/anonymousStats/server";
import { errorText } from "@/lib/i18n/errors";
import { SettingsSection } from "./settings/SettingsSection";

export const ANONYMOUS_STATS_SECTION_ID = "anonymous-stats";

/**
 * Settings → System: the opt-in anonymous statistics, off by default. The
 * switch saves at once; under it, the exact request the instance sends, with
 * its real identifier once there is one.
 */
export function AnonymousStatsSettings({ initial }: { initial: StatsFormState }) {
  const t = useT();
  const [state, setState] = useState(initial);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const fromEnv = state.source === "env";

  async function toggle(enabled: boolean) {
    setBusy(true);
    setMessage(undefined);
    try {
      const next = await api<StatsFormState>("/api/admin/anonymous-stats", { method: "PUT", body: { enabled } });
      setState(next);
      setMessage({ ok: true, text: t(next.enabled ? "admin.anonymousStats.turnedOn" : "admin.anonymousStats.turnedOff") });
    } catch (err) {
      const details = err instanceof ApiError ? err.details : undefined;
      // Set by the environment since this page loaded (a restart, another tab).
      setMessage({ ok: false, text: details?.anonymousStats === "env" ? t("admin.anonymousStats.fromEnv") : errorText(t, err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(false);
    }
  }

  // The same bytes the server sends: JSON.stringify of the same three keys, in the same order.
  const body = JSON.stringify({ instance: state.instance ?? t("admin.anonymousStats.newId"), version: state.version, arch: state.arch });

  return (
    <SettingsSection id={ANONYMOUS_STATS_SECTION_ID} title={t("admin.anonymousStats.title")} description={t("admin.anonymousStats.lead")}>
      {fromEnv && <p className="rounded-lg bg-sunken p-3 text-sm text-ink-soft">{t("admin.anonymousStats.fromEnv")}</p>}
      <Switch label={t("admin.anonymousStats.share")} hint={t("admin.anonymousStats.shareHint")} checked={state.enabled} disabled={fromEnv || busy} onChange={toggle} />
      <StatusMessage message={message} />
      <div className="space-y-2">
        <p className="text-sm font-medium text-ink">{t("admin.anonymousStats.preview")}</p>
        <pre data-stats-preview className="rounded-md bg-sunken p-3 font-mono text-[13px] leading-relaxed whitespace-pre-wrap text-ink-soft [overflow-wrap:anywhere]">
          {`POST ${state.url}\nContent-Type: application/json\nUser-Agent: ${state.userAgent}\n\n${body}`}
        </pre>
      </div>
      <p className="text-sm text-ink-muted">{t("admin.anonymousStats.receiver")}</p>
    </SettingsSection>
  );
}
