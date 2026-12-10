"use client";

import { useT } from "@/components/I18nProvider";
import { Field, Select } from "@/components/ui";
import { MODERATION_CHECKS, MODERATION_LEVELS, type AutoModeration, type ModerationLevel } from "@/lib/moderation/settings";

/**
 * The automatic checks of the event, one choice each: off, flag (listed under
 * "To review" for the hosts), set aside (also pending until approved). The
 * nudity check only where the server runs it (`NUDITY_DETECTION`).
 */
export function AutoModerationFields({ value, onChange, nudityCheck }: { value: AutoModeration; onChange: (value: AutoModeration) => void; nudityCheck: boolean }) {
  const t = useT();
  return (
    <fieldset className="space-y-4">
      <legend className="text-sm font-semibold text-ink">{t("admin.form.autoModeration")}</legend>
      <p className="-mt-2 text-sm text-ink-muted">{t("admin.form.autoModerationHint")}</p>
      <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
        {MODERATION_CHECKS.map((check) => {
          const unavailable = check === "nudity" && !nudityCheck;
          return (
            <Field key={check} label={t(`admin.form.checks.${check}`)} hint={check === "nudity" ? t(unavailable ? "admin.form.nudityUnavailable" : "admin.form.nudityHint") : undefined}>
              {(field) => (
                <Select
                  {...field}
                  value={unavailable ? "off" : value[check]}
                  disabled={unavailable}
                  onChange={(e) => onChange({ ...value, [check]: e.target.value as ModerationLevel })}
                  data-check={check}
                >
                  {MODERATION_LEVELS.map((level) => (
                    <option key={level} value={level}>
                      {t(`admin.form.levels.${level}`)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          );
        })}
      </div>
    </fieldset>
  );
}
