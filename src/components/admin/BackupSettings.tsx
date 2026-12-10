"use client";

import { Download, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, Field, Input, StatusMessage } from "@/components/ui";
import { DownloadButton } from "./DownloadButton";
import { SettingsSection } from "./settings/SettingsSection";
import { api } from "@/lib/client/api";
import { formatBytes } from "@/lib/format";
import { ScheduledBackups } from "./ScheduledBackups";
import type { BackupState } from "@/lib/backupTypes";

/**
 * Owners: one-click backup, restore from a backup, and how long ended events
 * are kept. Rendered with the server's numbers: nothing to wait for.
 */
export function BackupSettings({ locale, initial }: { locale: string; initial: BackupState }) {
  const t = useT();
  const [days, setDays] = useState(initial.retentionDays);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [restoreError, setRestoreError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();

  async function saveRetention() {
    setMessage(undefined);
    try {
      await api("/api/admin/backup/retention", { method: "PUT", body: { days } });
      setMessage({ ok: true, text: t("common.saved") });
    } catch {
      setMessage({ ok: false, text: t("admin.backup.retentionInvalid") });
    }
  }

  function restore() {
    if (!file) return;
    setRestoreError(undefined);
    setProgress(0);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/admin/backup/restore");
    xhr.setRequestHeader("Content-Type", "application/zip");
    xhr.upload.onprogress = (e) => e.lengthComputable && setProgress(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status === 200) {
        // Accounts now come from the backup: sign in again with them.
        router.replace("/admin/login");
        router.refresh();
        return;
      }
      let details: Record<string, string> = {};
      try {
        details = JSON.parse(xhr.responseText).details ?? {};
      } catch {}
      const detail = details.file ?? "";
      setRestoreError(
        detail === "busy"
          ? t("admin.backup.busy")
          : detail === "too_new"
            ? t("admin.backup.tooNew", { version: details.version ?? "?", current: details.current ?? "?" })
            : t("admin.backup.restoreFailed", { reason: detail || String(xhr.status) }),
      );
      setProgress(null);
    };
    xhr.onerror = () => {
      setRestoreError(t("errors.generic"));
      setProgress(null);
    };
    xhr.send(file);
  }

  return (
    <>
      <SettingsSection id="backup" title={t("admin.backup.title")} description={t("admin.backup.hint")}>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-sunken p-4">
          <p className="text-sm tabular-nums text-ink-soft">
            {t(initial.estimated ? "admin.backup.contentsEstimate" : "admin.backup.contents", { files: initial.files, size: formatBytes(initial.bytes, locale), storage: initial.storage })}
          </p>
          {/* The backup is gathered before its first byte: on a big instance that takes minutes. */}
          <DownloadButton href="/api/admin/backup?download=1" preparing={t("admin.downloadState.preparingBackup")} giveUpMs={10 * 60_000} slowHint={t("admin.downloadState.backupSlow")}>
            <Download className="size-4" aria-hidden />
            {t("admin.backup.download")}
          </DownloadButton>
        </div>
      </SettingsSection>

      <ScheduledBackups locale={locale} initial={initial} />

      <SettingsSection id="restore" title={t("admin.backup.restore")} description={t("admin.backup.restoreHint")}>
        <input ref={input} type="file" accept=".zip,application/zip" hidden onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => input.current?.click()} disabled={progress !== null}>
            <Upload className="size-4" aria-hidden />
            {file ? file.name : t("admin.backup.choose")}
          </Button>
          {file && (
            <Button variant="danger" onClick={restore} loading={progress !== null}>
              {t("admin.backup.confirmRestore")}
            </Button>
          )}
        </div>
        {progress !== null && (
          <p role="status" className="text-sm tabular-nums text-ink-muted">
            {progress < 1 ? t("admin.backup.uploading", { percent: Math.round(progress * 100) }) : t("admin.backup.restoring")}
          </p>
        )}
        {restoreError && <p className="text-sm text-danger">{restoreError}</p>}
      </SettingsSection>

      <SettingsSection id="retention" title={t("admin.backup.retention")} description={t("admin.backup.retentionLead")}>
        <Field label={t("admin.backup.retentionDays")} hint={t("admin.backup.retentionHint")}>
          {(field) => (
            <Input {...field} type="number" min={0} max={3650} value={days} onChange={(e) => setDays(Number(e.target.value) || 0)} className="max-w-32" />
          )}
        </Field>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <StatusMessage message={message} />
          <Button onClick={saveRetention}>{t("common.save")}</Button>
        </div>
      </SettingsSection>
    </>
  );
}
