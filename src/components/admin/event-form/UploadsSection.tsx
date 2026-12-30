"use client";

import { useLocale, useT } from "@/components/I18nProvider";
import { Field, Input, Select, Switch } from "@/components/ui";
import { AutoModerationFields } from "./AutoModerationFields";
import { MAX_STORAGE_MB, type CaptureMode } from "@/lib/constants";
import { formatBytes } from "@/lib/format";
import { FormSection } from "./FormSection";
import type { SectionProps } from "./state";

// Most common first: the camera-only mode is the reason the app exists.
const MODE_ORDER: CaptureMode[] = ["camera", "both", "picker"];

export function UploadsSection({ form, set, errors, videoMaxSeconds, nudityCheck = false, usedBytes }: SectionProps & { usedBytes?: number; videoMaxSeconds?: number; nudityCheck?: boolean }) {
  const t = useT();
  const locale = useLocale();
  return (
    <FormSection id="uploads" title={t("admin.form.sections.uploads")} description={t("admin.form.sectionHints.uploads")}>
      <Switch label={t("admin.form.uploadsOpen")} checked={form.uploadsOpen} onChange={(v) => set("uploadsOpen", v)} />
      <Field label={t("admin.form.uploadsCloseAt")} error={errors.uploadsCloseAt}>
        {(field) => <Input {...field} type="datetime-local" value={form.uploadsCloseAt} onChange={(e) => set("uploadsCloseAt", e.target.value)} />}
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={t("admin.form.captureMode")}>
          {(field) => (
            <Select {...field} value={form.captureMode} onChange={(e) => set("captureMode", e.target.value as CaptureMode)}>
              {MODE_ORDER.map((mode) => (
                <option key={mode} value={mode}>
                  {t(`admin.form.captureModes.${mode}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("admin.form.maxPhotos")} hint={t("admin.form.maxPhotosHint")} error={errors.maxPhotosPerGuest}>
          {(field) => (
            <Input {...field} type="number" min={0} max={10000} value={form.maxPhotosPerGuest} onChange={(e) => set("maxPhotosPerGuest", Number(e.target.value) || 0)} />
          )}
        </Field>
      </div>
      <Field label={t("admin.form.maxStorage")} hint={[t("admin.form.maxStorageHint"), usedBytes === undefined ? "" : t("admin.form.maxStorageUsed", { used: formatBytes(usedBytes, locale) })].join(" ").trim()} error={errors.maxStorageMb}>
        {(field) => (
          <Input {...field} type="number" min={0} max={MAX_STORAGE_MB} step={100} inputMode="numeric" value={form.maxStorageMb} onChange={(e) => set("maxStorageMb", Number(e.target.value) || 0)} className="sm:max-w-xs" />
        )}
      </Field>
      <Switch
        label={t("admin.form.allowVideos")}
        hint={[t("admin.form.allowVideosHint"), videoMaxSeconds ? t("admin.form.allowVideosLimit", { n: videoMaxSeconds }) : ""].join(" ").trim()}
        checked={form.allowVideos}
        onChange={(v) => set("allowVideos", v)}
      />
      {form.captureMode !== "picker" && (
        <Switch label={t("admin.form.liveCamera")} hint={t("admin.form.liveCameraHint")} checked={form.liveCamera} onChange={(v) => set("liveCamera", v)} />
      )}
      <Field label={t("admin.form.moderation")}>
        {(field) => (
          <Select {...field} value={form.moderation} onChange={(e) => set("moderation", e.target.value as SectionProps["form"]["moderation"])}>
            <option value="post">{t("admin.form.moderationModes.post")}</option>
            <option value="pre">{t("admin.form.moderationModes.pre")}</option>
          </Select>
        )}
      </Field>
      <AutoModerationFields value={form.autoModeration} onChange={(v) => set("autoModeration", v)} nudityCheck={nudityCheck} />
    </FormSection>
  );
}
