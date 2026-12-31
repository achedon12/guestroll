"use client";

import { AlertTriangle } from "lucide-react";
import { useT } from "@/components/I18nProvider";
import { Button, ColorField, Field, Input, Textarea } from "@/components/ui";
import { inkContrast, readableButton } from "@/lib/color";
import { FormSection } from "./FormSection";
import type { SectionProps } from "./state";

export function DetailsSection({ form, set, errors }: SectionProps) {
  const t = useT();
  return (
    <FormSection id="details" title={t("admin.form.sections.details")} description={t("admin.form.sectionHints.details")}>
      <Field label={t("admin.form.name")} error={errors.name}>
        {(field) => <Input {...field} value={form.name} onChange={(e) => set("name", e.target.value)} required minLength={2} maxLength={80} />}
      </Field>
      <Field label={t("admin.form.description")} hint={t("admin.form.descriptionHint")} error={errors.description}>
        {(field) => <Textarea {...field} value={form.description} onChange={(e) => set("description", e.target.value)} maxLength={500} />}
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={t("admin.form.date")} error={errors.eventDate}>
          {(field) => <Input {...field} type="date" value={form.eventDate} onChange={(e) => set("eventDate", e.target.value)} />}
        </Field>
        <Field label={t("admin.form.color")} error={errors.accentColor}>
          {(field) => (
            <>
              <ColorField id={field.id} label={form.accentColor} value={form.accentColor} onChange={(v) => set("accentColor", v)} />
              <div role="status">
                {inkContrast(form.accentColor) < 4.5 && (
                  <div className="space-y-2">
                    <p className="flex gap-2 text-sm text-stamp-text">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                      {t("admin.form.colorHardToRead")}
                    </p>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        set("accentColor", readableButton(form.accentColor).background);
                        // The button goes away with the warning: the focus stays on the field.
                        document.getElementById(field.id)?.focus();
                      }}
                    >
                      {t("admin.form.colorUseDarker")}
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </Field>
      </div>
    </FormSection>
  );
}
