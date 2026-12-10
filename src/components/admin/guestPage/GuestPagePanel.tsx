"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { Button, cn, Field, Input, SegmentedControl, Select, StatusMessage, Switch, Textarea } from "@/components/ui";
import { SettingsSection } from "@/components/admin/settings/SettingsSection";
import { ApiError, api } from "@/lib/client/api";
import { LOCALES } from "@/lib/constants";
import type { AdminEvent } from "@/lib/events";
import { BODY_FONT_IDS, FONT_IDS, fontFaceCss, FONTS, fontStack, isFontId, type FontId } from "@/lib/guestPage/fonts";
import { applyPreset, IMAGE_MODES, matchesPreset, PRESET_VALUES, PRESETS, TEXT_FIELDS, TEXT_LIMITS, type GuestPageStyle, type TextField, type TextScope } from "@/lib/guestPage/style";
import { pageVeil } from "@/lib/guestPage/veil";
import { errorText } from "@/lib/i18n/errors";
import { localeOptionLabel } from "@/lib/i18n/locale";
import { useUnsavedChanges } from "../UnsavedChanges";
import { GuestPagePreview } from "./GuestPagePreview";
import { PageImageField } from "./PageImageField";

type Form = Omit<GuestPageStyle, "image" | "card">;

const toForm = ({ image: _image, card: _card, ...form }: GuestPageStyle): Form => form;

// Every face once, for the preset samples: an admin page, so loading them all is fine.
const ALL_FONTS_CSS = fontFaceCss(FONT_IDS);

/** The custom guest page: its settings on the left, the page on a phone beside them, both themes. */
export function GuestPagePanel({ event: initial }: { event: AdminEvent }) {
  const t = useT();
  const uiLocale = useLocale();
  const router = useRouter();
  const [event, setEvent] = useState(initial);
  const [form, setForm] = useState(() => toForm(initial.guestPage));
  const [saved, setSaved] = useState(form);
  const [scope, setScope] = useState<TextScope>("all");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);
  const ids = useId();
  useUnsavedChanges(dirty);

  useEffect(() => {
    if (!message?.ok) return;
    const timer = setTimeout(() => setMessage(undefined), 3_000);
    return () => clearTimeout(timer);
  }, [message]);

  const style: GuestPageStyle = { ...form, image: event.guestPage.image, card: event.guestPage.card };
  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setMessage(undefined);
    setForm((f) => ({ ...f, [key]: value }));
  };
  const setText = (field: TextField, value: string) => {
    setMessage(undefined);
    setForm((f) => ({ ...f, texts: { ...f.texts, [scope]: { ...f.texts[scope], [field]: value } } }));
  };
  const preset = matchesPreset(form);
  const previewLocale = scope === "all" ? (event.defaultLocale ?? uiLocale) : scope;
  const veil = event.guestPage.image ? pageVeil(event.guestPage.image.tones) : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(undefined);
    try {
      const { event: next } = await api<{ event: AdminEvent }>(`/api/admin/events/${event.id}`, { method: "PATCH", body: { guestPage: form } });
      const nextForm = toForm(next.guestPage);
      setEvent(next);
      setForm(nextForm);
      setSaved(nextForm);
      setMessage({ ok: true, text: t("common.saved") });
      router.refresh();
    } catch (err) {
      setMessage({ ok: false, text: errorText(t, err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(false);
    }
  }

  // A picture is saved on its own: the rest of the form keeps its unsaved values.
  const onImage = (next: AdminEvent) => {
    setEvent((e) => ({ ...e, guestPage: { ...e.guestPage, image: next.guestPage.image, card: next.guestPage.card } }));
    setMessage({ ok: true, text: t("common.saved") });
  };
  const onImageError = (text: string) => setMessage({ ok: false, text });

  const fontLabel = (id: FontId | null) => (id ? FONTS[id].name : t("admin.guestPage.appFont"));
  const texts = form.texts[scope] ?? {};

  return (
    <form onSubmit={submit} className="grid gap-x-10 gap-y-8 xl:grid-cols-[minmax(0,1fr)_auto]">
      <style>{ALL_FONTS_CSS}</style>
      <div className="min-w-0">
        <SettingsSection title={t("admin.guestPage.title")} description={t("admin.guestPage.hint")} className="first:pt-0">
          <Switch label={t("admin.guestPage.enabled")} hint={t("admin.guestPage.enabledHint")} checked={form.enabled} onChange={(v) => set("enabled", v)} />
          {!form.enabled && <p className="rounded-lg bg-sunken px-3 py-2 text-sm text-ink-soft">{t("admin.guestPage.offNotice")}</p>}
        </SettingsSection>

        <SettingsSection title={t("admin.guestPage.presets")} description={t("admin.guestPage.presetsHint")}>
          <div role="radiogroup" aria-label={t("admin.guestPage.presets")} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {PRESETS.map((id) => {
              const heading = PRESET_VALUES[id].headingFont;
              return (
                <label
                  key={id}
                  className={cn(
                    "flex min-h-11 cursor-pointer flex-col gap-1 rounded-lg p-3 ring-1 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ink",
                    preset === id ? "bg-surface ring-2 ring-ink" : "ring-line hover:bg-surface/60",
                  )}
                >
                  <input type="radio" name={`${ids}-preset`} value={id} checked={preset === id} onChange={() => setForm((f) => applyPreset(f, id))} className="sr-only" />
                  <span aria-hidden className="truncate text-2xl leading-tight" style={heading ? { fontFamily: fontStack(heading), fontWeight: FONTS[heading].headingWeight } : undefined}>
                    Aa
                  </span>
                  <span className="text-sm font-medium">{t(`admin.guestPage.presetNames.${id}`)}</span>
                </label>
              );
            })}
          </div>
        </SettingsSection>

        <SettingsSection title={t("admin.guestPage.picture")} description={t("admin.guestPage.pictureHint")}>
          <PageImageField eventId={event.id} slug={event.slug} kind="image" image={event.guestPage.image} onChange={onImage} onError={onImageError} />
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("admin.guestPage.placement")}</p>
            <SegmentedControl composite fit name={t("admin.guestPage.placement")} value={form.imageMode} options={IMAGE_MODES} onChange={(v) => set("imageMode", v)} label={(v) => t(`admin.guestPage.placements.${v}`)} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {(["focusX", "focusY"] as const).map((key) => (
              <Field key={key} label={t(`admin.guestPage.${key}`)}>
                {(field) => <input {...field} type="range" min={0} max={100} step={1} value={form[key]} onChange={(e) => set(key, Number(e.target.value))} className="h-11 w-full accent-ink" />}
              </Field>
            ))}
          </div>
          {veil && form.imageMode === "background" && (
            <p className="text-xs text-ink-muted">{t("admin.guestPage.veil", { light: Math.round(veil.light * 100), dark: Math.round(veil.dark * 100) })}</p>
          )}
        </SettingsSection>

        <SettingsSection title={t("admin.guestPage.fonts")} description={t("admin.guestPage.fontsHint")}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("admin.guestPage.headingFont")}>
              {(field) => (
                <Select {...field} value={form.headingFont ?? ""} onChange={(e) => set("headingFont", isFontId(e.target.value) ? e.target.value : null)}>
                  <option value="">{fontLabel(null)}</option>
                  {FONT_IDS.map((id) => (
                    <option key={id} value={id}>
                      {fontLabel(id)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label={t("admin.guestPage.bodyFont")}>
              {(field) => (
                <Select {...field} value={form.bodyFont ?? ""} onChange={(e) => set("bodyFont", isFontId(e.target.value) ? e.target.value : null)}>
                  <option value="">{fontLabel(null)}</option>
                  {BODY_FONT_IDS.map((id) => (
                    <option key={id} value={id}>
                      {fontLabel(id)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("admin.guestPage.align")}</p>
            <SegmentedControl composite fit name={t("admin.guestPage.align")} value={form.align} options={["start", "center"] as const} onChange={(v) => set("align", v)} label={(v) => t(`admin.guestPage.aligns.${v}`)} />
          </div>
        </SettingsSection>

        <SettingsSection title={t("admin.guestPage.texts")} description={t("admin.guestPage.textsHint")}>
          <Field label={t("admin.guestPage.language")}>
            {(field) => (
              <Select {...field} value={scope} onChange={(e) => setScope(e.target.value as TextScope)}>
                <option value="all">{t("admin.guestPage.allLanguages")}</option>
                {LOCALES.map((locale) => (
                  <option key={locale} value={locale} lang={locale}>
                    {localeOptionLabel(locale, uiLocale)}
                    {Object.values(form.texts[locale] ?? {}).some(Boolean) ? ` · ${t("admin.guestPage.translated")}` : ""}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {TEXT_FIELDS.filter((field) => field !== "cardAlt" || event.guestPage.card).map((field) => {
            const value = texts[field] ?? "";
            const fallback = scope === "all" ? undefined : form.texts.all?.[field];
            const placeholder = fallback || { title: event.name, subtitle: "", welcome: event.description, button: event.captureMode === "picker" ? t("guest.pickPhotos") : t("guest.takePhoto"), cardAlt: t("guest.invitation") }[field];
            const hint = `${t(`admin.guestPage.fieldHints.${field}`)} ${t("admin.guestPage.count", { n: [...value].length, max: TEXT_LIMITS[field] })}`;
            return (
              <Field key={`${scope}-${field}`} label={t(`admin.guestPage.fields.${field}`)} hint={hint}>
                {(control) =>
                  field === "welcome" ? (
                    <Textarea {...control} rows={4} maxLength={TEXT_LIMITS[field]} value={value} placeholder={placeholder} onChange={(e) => setText(field, e.target.value)} lang={scope === "all" ? undefined : scope} />
                  ) : (
                    <Input {...control} maxLength={TEXT_LIMITS[field]} value={value} placeholder={placeholder} onChange={(e) => setText(field, e.target.value)} lang={scope === "all" ? undefined : scope} />
                  )
                }
              </Field>
            );
          })}
        </SettingsSection>

        <SettingsSection title={t("admin.guestPage.card")} description={t("admin.guestPage.cardHint")}>
          <PageImageField eventId={event.id} slug={event.slug} kind="card" image={event.guestPage.card} onChange={onImage} onError={onImageError} />
        </SettingsSection>

        <SettingsSection title={t("admin.share.wall")} description={t("admin.guestPage.wallHint")}>
          <Switch label={t("admin.guestPage.onWall")} checked={form.onWall} onChange={(v) => set("onWall", v)} />
        </SettingsSection>

        {/* As the settings form: the bar shows while there's something to save or to say. */}
        {(dirty || message) && (
        <div className="sticky bottom-0 z-10 -mx-(--admin-gutter) flex flex-wrap items-center justify-end gap-3 border-t border-line bg-surface px-(--admin-gutter) py-3 md:mx-0 md:mb-4 md:rounded-xl md:border md:px-4 md:shadow-lift">
          {dirty && (
            <p className="mr-auto flex items-center gap-2 text-sm font-medium">
              <span className="size-2 rounded-full bg-accent" aria-hidden />
              {t("admin.form.unsaved")}
            </p>
          )}
          <StatusMessage message={message} />
          {dirty && (
            <Button variant="ghost" onClick={() => setForm(saved)}>
              {t("admin.form.discard")}
            </Button>
          )}
          {dirty && (
            <Button type="submit" loading={busy}>
              {t("common.save")}
            </Button>
          )}
        </div>
        )}
      </div>

      <aside aria-label={t("admin.guestPage.preview")} className="min-w-0 xl:sticky xl:top-24 xl:self-start">
        <h2 className="mb-3 text-lg font-bold tracking-tight">{t("admin.guestPage.preview")}</h2>
        <GuestPagePreview event={event} style={style} locale={previewLocale} />
      </aside>
    </form>
  );
}
