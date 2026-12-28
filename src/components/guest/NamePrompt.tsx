"use client";

import { useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, Input } from "@/components/ui";
import { errorText } from "@/lib/i18n/errors";

interface NamePromptProps {
  slug: string;
  initial?: string;
  /**
   * The hosts require a name: no way to stay anonymous, and a name the server
   * refused keeps the prompt open with why, instead of carrying on without one.
   */
  required?: boolean;
  /** With a name required, going back to the page keeping the current one (changing it, not giving it). */
  onCancel?: () => void;
  onDone: (name: string | null) => void;
}

export function NamePrompt({ slug, initial = "", required = false, onCancel, onDone }: NamePromptProps) {
  const t = useT();
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    const res = await fetch(`/api/e/${slug}/guest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) return onDone(((await res.json()) as { name: string }).name);
    if (!required) return onDone(null);
    const data = res ? ((await res.json().catch(() => ({}))) as { error?: string; details?: { name?: string } }) : {};
    setError(data.details?.name === "required" ? t("guest.nameMissing") : errorText(t, data.error));
  }

  return (
    <form onSubmit={submit} className="w-full space-y-5">
      <div className="space-y-2">
        <h2 className="text-3xl font-bold tracking-tight">{t("guest.nameTitle")}</h2>
        <p className="text-[15px] text-pretty text-ink-soft">{t(required ? "guest.nameRequiredHint" : "guest.nameHint")}</p>
      </div>
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={t("guest.namePlaceholder")}
        aria-label={t("guest.namePlaceholder")}
        aria-invalid={error ? true : undefined}
        maxLength={40}
        autoComplete="given-name"
        required
        className="h-13 text-lg"
      />
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <Button type="submit" size="lg" loading={busy}>
          {t("guest.nameSubmit")}
        </Button>
        {!required ? (
          <Button variant="ghost" onClick={() => onDone(null)}>
            {t("guest.nameSkip")}
          </Button>
        ) : (
          onCancel && (
            <Button variant="ghost" onClick={onCancel}>
              {t("common.cancel")}
            </Button>
          )
        )}
      </div>
    </form>
  );
}
