"use client";

import { useLocale, useT } from "@/components/I18nProvider";
import { Field, Select, Switch } from "@/components/ui";
import { LOCALES } from "@/lib/constants";
import { localeOptionLabel } from "@/lib/i18n/locale";
import { FormSection } from "./FormSection";
import type { EventFormState, SectionProps } from "./state";

export function GuestsSection({ form, set }: SectionProps) {
  const t = useT();
  const uiLocale = useLocale();
  return (
    <FormSection id="guests" title={t("admin.form.sections.guests")} description={t("admin.form.sectionHints.guests")}>
      <Field label={t("admin.form.defaultLocale")} hint={t("admin.form.defaultLocaleHint")}>
        {(field) => (
          <Select {...field} value={form.defaultLocale} onChange={(e) => set("defaultLocale", e.target.value as EventFormState["defaultLocale"])}>
            <option value="">{t("admin.form.autoLocale")}</option>
            {LOCALES.map((locale) => (
              <option key={locale} value={locale} lang={locale}>
                {localeOptionLabel(locale, uiLocale)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t("admin.form.sharedAlbum")} hint={t("admin.form.sharedAlbumHint")}>
        {(field) => (
          <Select {...field} value={form.sharedAlbum} onChange={(e) => set("sharedAlbum", e.target.value as EventFormState["sharedAlbum"])}>
            {(["off", "during", "after"] as const).map((mode) => (
              <option key={mode} value={mode}>
                {t(`admin.form.sharedAlbumModes.${mode}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {/* Hearts are about the others' photos: no shared album, nothing to react to. */}
      {form.sharedAlbum !== "off" && (
        <Switch label={t("admin.form.guestReactions")} hint={t("admin.form.guestReactionsHint")} checked={form.guestReactions} onChange={(v) => set("guestReactions", v)} />
      )}
      <Switch label={t("admin.form.guestCaptions")} hint={t("admin.form.guestCaptionsHint")} checked={form.guestCaptions} onChange={(v) => set("guestCaptions", v)} />
      <Switch label={t("admin.form.guestDeletion")} hint={t("admin.form.guestDeletionHint")} checked={form.guestDeletion} onChange={(v) => set("guestDeletion", v)} />
      <Switch label={t("admin.form.askGuestName")} checked={form.askGuestName} onChange={(v) => set("askGuestName", v)} />
      {/* Requiring a name only means something while names are asked. */}
      {form.askGuestName && (
        <Switch label={t("admin.form.requireGuestName")} hint={t("admin.form.requireGuestNameHint")} checked={form.requireGuestName} onChange={(v) => set("requireGuestName", v)} />
      )}
    </FormSection>
  );
}
