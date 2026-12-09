"use client";

import { useState } from "react";
import { useT } from "@/components/I18nProvider";
import { StatusMessage, Switch } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import type { StatsFormState } from "@/lib/anonymousStats/server";
import { DEFAULT_STATS_URL, PING_PATH, type UsageSnapshot } from "@/lib/anonymousStats/settings";
import { errorText } from "@/lib/i18n/errors";
import { SettingsSection } from "./settings/SettingsSection";

export const ANONYMOUS_STATS_SECTION_ID = "anonymous-stats";

/** The usage fields in the order `buildPing` sends them. */
const usageInOrder = ({ deploy, updater, storage, mail, sso, backups, events }: UsageSnapshot): UsageSnapshot => ({ deploy, updater, storage, mail, sso, backups, events });

/**
 * Settings → System: the anonymous statistics, on by default, and their off switch. The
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

  // The same bytes the server sends: JSON.stringify of the same ten keys, in the same order.
  // Locked off by ANONYMOUS_STATS, no id will be made from here: say so instead of "made when turned on".
  const placeholder = t(fromEnv && !state.enabled ? "admin.anonymousStats.newIdLocked" : "admin.anonymousStats.newId");
  const body = JSON.stringify({ instance: state.instance ?? placeholder, version: state.version, arch: state.arch, ...usageInOrder(state.usage) });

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
        <p className="text-xs text-ink-muted">{t("admin.anonymousStats.standardHeaders")}</p>
      </div>
      {/* What the maintainer's service keeps is only promised for it: another STATS_URL is someone else's. */}
      <p className="text-sm text-ink-muted">{t(state.url === `${DEFAULT_STATS_URL}${PING_PATH}` ? "admin.anonymousStats.receiver" : "admin.anonymousStats.receiverOther")}</p>
    </SettingsSection>
  );
}
