"use client";

/* eslint-disable @next/next/no-img-element -- photos come from an auth-checked route, not a static asset */
import { ArrowLeft, ArrowRight, Clock, EyeOff, Heart, ImagePlus, Mail, Pin, PinOff, RefreshCw, Send, Sparkles, Star, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { mediaUrl } from "@/components/guest/PhotoGrid";
import { useLocale, useT } from "@/components/I18nProvider";
import { Badge, Button, buttonClass, Card, CardTitle, cn, Field, Input, Switch, Textarea, useConfirm } from "@/components/ui";
import { api } from "@/lib/client/api";
import { formatNumber } from "@/lib/format";
import { pluralSuffix } from "@/lib/i18n/plural";
import { SOUVENIR_MESSAGE_MAX } from "@/lib/souvenir/input";
import { SOUVENIR_SIZE } from "@/lib/souvenir/select";
import type { SouvenirPhotoDto, SouvenirState } from "@/lib/souvenir/page";
import { CopyField } from "./CopyField";
import { EmptyPanel } from "./EmptyPanel";
import { SouvenirPicker } from "./SouvenirPicker";
import { SouvenirPublish } from "./SouvenirPublish";
import { useUnsavedChanges } from "./UnsavedChanges";
import { useAction } from "./useAction";

/**
 * The souvenir album: the selection proposed from the favorites, hearts and
 * sharpness, which the hosts edit (add, remove, move, pin), then publish.
 * Guests see nothing of it until then.
 */
export function SouvenirPanel({ eventId, baseUrl, initial }: { eventId: string; baseUrl: string; initial: SouvenirState }) {
  const t = useT();
  const locale = useLocale();
  const confirm = useConfirm();
  const [state, setState] = useState(initial);
  const [picking, setPicking] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const { run, pending } = useAction();
  const visible = state.photos.filter((p) => p.status === "visible").length;
  const url = state.link ? `${baseUrl}/g/${state.link.token}` : null;
  // Focus to put back on a tile's button once the list renders again (a move, a removal):
  // set after the answer is applied, so the effect sees the new order, buttons enabled.
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    // Not while the action runs: the tile's buttons are disabled then, and can't take focus.
    if (pending || !refocus.current) return;
    const id = refocus.current;
    refocus.current = null;
    let target = document.getElementById(id) as HTMLButtonElement | null;
    // Moved to the first or last place, its arrow is now disabled: the pin, next to it.
    if (target?.disabled) target = document.getElementById(id.replace(/^souvenir-(earlier|later)-/, "souvenir-pin-")) as HTMLButtonElement | null;
    target?.focus();
  }, [pending, state]);

  const apply = (res: { ok: boolean; value?: { souvenir: SouvenirState } }) => {
    if (res.ok && res.value) setState(res.value.souvenir);
    return res.ok;
  };

  async function generate() {
    if (state.generatedAt !== null) {
      const ok = await confirm({ title: t("admin.souvenir.regenerateTitle"), body: t("admin.souvenir.regenerateBody"), confirmLabel: t("admin.souvenir.regenerate") });
      if (!ok) return;
    }
    apply(await run(() => api<{ souvenir: SouvenirState }>(`/api/admin/events/${eventId}/souvenir`, { method: "POST" }), { success: t("admin.souvenir.generated") }));
  }

  async function move(photo: SouvenirPhotoDto, by: -1 | 1) {
    const at = state.photos.findIndex((p) => p.id === photo.id) + by;
    if (at < 0 || at >= state.photos.length) return;
    const ok = apply(
      await run(() => api<{ souvenir: SouvenirState }>(`/api/admin/events/${eventId}/souvenir/photos/${photo.id}`, { method: "PATCH", body: { position: at } }), {
        success: t("admin.souvenir.moved", { n: at + 1 }),
      }),
    );
    if (ok) refocus.current = tileButtonId(photo.id, by < 0 ? "earlier" : "later");
  }

  async function pin(photo: SouvenirPhotoDto) {
    if (apply(await run(() => api<{ souvenir: SouvenirState }>(`/api/admin/events/${eventId}/souvenir/photos/${photo.id}`, { method: "PATCH", body: { pinned: !photo.pinned } })))) {
      refocus.current = tileButtonId(photo.id, "pin");
    }
  }

  async function remove(photo: SouvenirPhotoDto) {
    const index = state.photos.findIndex((p) => p.id === photo.id);
    const neighbour = state.photos[index + 1] ?? state.photos[index - 1];
    if (apply(await run(() => api<{ souvenir: SouvenirState }>(`/api/admin/events/${eventId}/souvenir/photos/${photo.id}`, { method: "DELETE" }), { success: t("admin.souvenir.removed") }))) {
      refocus.current = neighbour ? tileButtonId(neighbour.id, "remove") : "souvenir-add";
    }
  }

  const date = (ms: number) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms));

  return (
    <div className="space-y-8 md:space-y-10">
      <section aria-labelledby="souvenir-heading" className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-prose space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <h2 id="souvenir-heading" className="font-display text-2xl">
                {t("admin.souvenir.title")}
              </h2>
              {state.publishedAt ? <Badge tone="ok">{t("admin.souvenir.statusPublished", { date: date(state.publishedAt) })}</Badge> : <Badge>{t("admin.souvenir.statusDraft")}</Badge>}
            </div>
            <p className="text-sm text-pretty text-ink-muted">{state.publishedAt ? t("admin.souvenir.introPublished") : t("admin.souvenir.intro")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={generate} loading={pending && !picking && !publishing}>
              {state.generatedAt === null ? <Sparkles className="size-4" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
              {state.generatedAt === null ? t("admin.souvenir.generate") : t("admin.souvenir.regenerate")}
            </Button>
            <Button id="souvenir-add" variant="secondary" onClick={() => setPicking(true)}>
              <ImagePlus className="size-4" aria-hidden />
              {t("admin.souvenir.addPhotos")}
            </Button>
            {!state.publishedAt && (
              <Button onClick={() => setPublishing(true)} disabled={visible === 0}>
                <Send className="size-4" aria-hidden />
                {t("admin.souvenir.publish")}
              </Button>
            )}
          </div>
        </div>

        <PublishedCard state={state} url={url} onPublish={() => setPublishing(true)} />

        {state.photos.length === 0 ? (
          <EmptyPanel icon={Sparkles}>{state.generatedAt === null ? t("admin.souvenir.notGenerated") : t("admin.souvenir.empty")}</EmptyPanel>
        ) : (
          <>
            <p className="text-sm text-ink-muted tabular-nums">
              {t(`admin.souvenir.count${pluralSuffix(locale, visible)}`, { n: formatNumber(visible, locale) })}
              {state.generatedAt !== null && <> {t("admin.souvenir.generatedAt", { date: date(state.generatedAt) })}</>}
            </p>
            <ol aria-label={t("admin.souvenir.title")} className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-7 min-[120rem]:grid-cols-8">
              {state.photos.map((photo, index) => (
                <Tile key={photo.id} photo={photo} index={index} last={index === state.photos.length - 1} busy={pending} onMove={move} onPin={pin} onRemove={remove} />
              ))}
            </ol>
          </>
        )}
      </section>

      <SouvenirSettings eventId={eventId} state={state} onSaved={setState} />

      {picking && (
        <SouvenirPicker
          eventId={eventId}
          taken={new Set(state.photos.map((p) => p.id))}
          onClose={() => setPicking(false)}
          onAdded={(next) => {
            setState(next);
            setPicking(false);
          }}
        />
      )}
      {publishing && (
        <SouvenirPublish
          eventId={eventId}
          state={state}
          photos={visible}
          onClose={() => setPublishing(false)}
          onPublished={(next) => {
            setState(next);
            setPublishing(false);
          }}
        />
      )}
    </div>
  );
}

const tileButtonId = (photoId: string, action: "earlier" | "later" | "pin" | "remove") => `souvenir-${action}-${photoId}`;

/** One photo of the album, with its place, what it carries (favorite, hearts) and the hosts' controls. */
function Tile({
  photo,
  index,
  last,
  busy,
  onMove,
  onPin,
  onRemove,
}: {
  photo: SouvenirPhotoDto;
  index: number;
  last: boolean;
  busy: boolean;
  onMove: (photo: SouvenirPhotoDto, by: -1 | 1) => void;
  onPin: (photo: SouvenirPhotoDto) => void;
  onRemove: (photo: SouvenirPhotoDto) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const name = photo.guestName ?? t("admin.anonymous");
  // Touch-sized on a phone: the icon buttons are as wide as they are high.
  const icon = cn(buttonClass("ghost", "sm"), "px-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11");
  const shown = photo.status === "visible";
  return (
    <li className="flex flex-col rounded-lg bg-surface ring-1 ring-line">
      <div className="relative">
        <img src={mediaUrl(photo.id, "thumb")} alt={t("admin.souvenir.photoAlt", { n: index + 1, name })} loading="lazy" decoding="async" className={cn("aspect-square w-full rounded-t-lg bg-sunken object-cover", !shown && "opacity-40 grayscale")} />
        <span className="pointer-events-none absolute top-1.5 left-1.5 grid h-6 min-w-6 place-items-center rounded-full bg-surface px-1.5 text-xs font-semibold text-ink tabular-nums shadow-sm" aria-hidden>
          {index + 1}
        </span>
        <span className="pointer-events-none absolute top-1.5 right-1.5 flex gap-1">
          {photo.pinned && (
            <span className="grid size-6 place-items-center rounded-full bg-ink text-canvas shadow-sm" title={t("admin.souvenir.pinned")}>
              <Pin className="size-3.5" aria-label={t("admin.souvenir.pinned")} />
            </span>
          )}
          {photo.favorite && (
            <span className="grid size-6 place-items-center rounded-full bg-accent text-accent-ink shadow-sm" title={t("admin.moderation.favorite")}>
              <Star className="size-3.5 fill-current" aria-label={t("admin.moderation.favorite")} />
            </span>
          )}
        </span>
        {(photo.reactions ?? 0) > 0 && (
          <span className="pointer-events-none absolute bottom-1.5 left-1.5 flex h-6 items-center gap-1 rounded-full bg-surface px-1.5 text-xs font-semibold text-ink tabular-nums shadow-sm">
            <Heart className="size-3.5 fill-current text-heart" aria-hidden />
            <span className="sr-only">{t(`admin.moderation.tile.hearts${pluralSuffix(locale, photo.reactions!)}`, { n: formatNumber(photo.reactions!, locale) })}</span>
            <span aria-hidden>{formatNumber(photo.reactions!, locale)}</span>
          </span>
        )}
        {!shown && (
          <span className="absolute inset-x-1.5 bottom-1.5 flex items-center gap-1 rounded-md bg-surface px-2 py-1 text-xs font-medium text-ink shadow-sm">
            {photo.status === "hidden" ? <EyeOff className="size-3.5 shrink-0" aria-hidden /> : <Clock className="size-3.5 shrink-0" aria-hidden />}
            {photo.status === "hidden" ? t("admin.souvenir.hiddenBadge") : t("admin.souvenir.pendingBadge")}
          </span>
        )}
      </div>
      <p className="truncate px-2 pt-1.5 text-xs text-ink-muted" title={name}>
        {name}
        {photo.source === "host" && <> ({t("admin.souvenir.hostAdded")})</>}
      </p>
      <div className="mt-auto flex items-center justify-between gap-0.5 p-1">
        <button id={tileButtonId(photo.id, "earlier")} type="button" className={icon} disabled={busy || index === 0} onClick={() => onMove(photo, -1)} aria-label={t("admin.souvenir.moveEarlier", { n: index + 1 })} title={t("admin.souvenir.moveEarlier", { n: index + 1 })}>
          <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
        </button>
        <button id={tileButtonId(photo.id, "later")} type="button" className={icon} disabled={busy || last} onClick={() => onMove(photo, 1)} aria-label={t("admin.souvenir.moveLater", { n: index + 1 })} title={t("admin.souvenir.moveLater", { n: index + 1 })}>
          <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
        </button>
        <button
          id={tileButtonId(photo.id, "pin")}
          type="button"
          className={icon}
          disabled={busy}
          onClick={() => onPin(photo)}
          aria-pressed={photo.pinned}
          aria-label={t("admin.souvenir.pinLabel", { n: index + 1 })}
          title={photo.pinned ? t("admin.souvenir.unpin") : t("admin.souvenir.pin")}
        >
          {photo.pinned ? <PinOff className="size-4" aria-hidden /> : <Pin className="size-4" aria-hidden />}
        </button>
        <button id={tileButtonId(photo.id, "remove")} type="button" className={cn(icon, "hover:text-danger")} disabled={busy} onClick={() => onRemove(photo)} aria-label={t("admin.souvenir.removeLabel", { n: index + 1 })} title={t("admin.souvenir.remove")}>
          <Trash2 className="size-4" aria-hidden />
        </button>
      </div>
    </li>
  );
}

/** Once published: the link and its password to pass on, and how the emails went (numbers, never addresses). */
function PublishedCard({ state, url, onPublish }: { state: SouvenirState; url: string | null; onPublish: () => void }) {
  const t = useT();
  const locale = useLocale();
  if (!state.publishedAt) return null;
  const d = state.delivery;
  return (
    <Card className="space-y-4">
      {url && state.link ? (
        <div className="space-y-3">
          <CardTitle as="h3">{t("admin.souvenir.link")}</CardTitle>
          <CopyField value={url} />
          {state.link.password ? (
            <div className="space-y-1.5">
              <p className="text-sm font-medium">{t("admin.souvenir.password")}</p>
              <CopyField value={state.link.password} label={t("admin.gallery.copyPassword")} />
            </div>
          ) : (
            <p className="text-sm text-ink-muted">{t("admin.souvenir.passwordUnreadable")}</p>
          )}
          <p className="text-sm text-ink-muted tabular-nums">{t("admin.gallery.views", { n: state.link.views })}</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-prose text-sm text-ink-soft">{t("admin.souvenir.linkGone")}</p>
          <Button variant="secondary" onClick={onPublish}>
            {t("admin.souvenir.newLink")}
          </Button>
        </div>
      )}
      <div className="space-y-2 border-t border-line pt-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Mail className="size-4" aria-hidden />
          {t("admin.souvenir.emails")}
        </h3>
        <p className="text-sm text-ink-soft tabular-nums">{t("admin.souvenir.delivery", { sent: formatNumber(d.sent, locale), pending: formatNumber(d.pending, locale), failed: formatNumber(d.failed, locale) })}</p>
        {!state.mailConfigured && <p className="text-sm text-ink-muted">{t("admin.souvenir.mailOff")}</p>}
        {d.waiting > 0 && url && (
          <Button size="sm" variant="secondary" onClick={onPublish}>
            <Send className="size-4" aria-hidden />
            {t(`admin.souvenir.sendWaiting${pluralSuffix(locale, d.waiting)}`, { n: formatNumber(d.waiting, locale) })}
          </Button>
        )}
      </div>
    </Card>
  );
}

/** The album's own settings: the hosts' words, its size, videos, and sending it on its own. */
function SouvenirSettings({ eventId, state, onSaved }: { eventId: string; state: SouvenirState; onSaved: (state: SouvenirState) => void }) {
  const t = useT();
  const locale = useLocale();
  const [message, setMessage] = useState(state.message);
  const [size, setSize] = useState(String(state.size));
  const [videos, setVideos] = useState(state.videos);
  const [autoSend, setAutoSend] = useState(state.autoSend);
  const { run, pending, error } = useAction();
  const sizeNumber = Number(size);
  const sizeValid = Number.isInteger(sizeNumber) && sizeNumber >= SOUVENIR_SIZE.min && sizeNumber <= SOUVENIR_SIZE.max;
  const length = [...message].length;
  const dirty = message !== state.message || size !== String(state.size) || videos !== state.videos || autoSend !== state.autoSend;
  useUnsavedChanges(dirty);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!sizeValid || length > SOUVENIR_MESSAGE_MAX) return;
    const res = await run(() => api<{ souvenir: SouvenirState }>(`/api/admin/events/${eventId}/souvenir`, { method: "PATCH", body: { message, size: sizeNumber, videos, autoSend } }), {
      success: t("admin.souvenir.settingsSaved"),
      inline: true,
    });
    if (res.ok) {
      onSaved(res.value.souvenir);
      setMessage(res.value.souvenir.message);
    }
  }

  return (
    <section aria-labelledby="souvenir-settings" className="space-y-5 border-t border-line pt-8 md:pt-10">
      <div className="space-y-1">
        <h2 id="souvenir-settings" className="font-display text-2xl">
          {t("admin.souvenir.settings")}
        </h2>
        <p className="max-w-prose text-sm text-ink-muted">{t("admin.souvenir.settingsHint")}</p>
      </div>
      <form onSubmit={save} className="max-w-2xl space-y-5">
        <Field
          label={t("admin.souvenir.message")}
          hint={`${t("admin.souvenir.messageHint")} ${t("admin.souvenir.messageCount", { n: formatNumber(length, locale), max: formatNumber(SOUVENIR_MESSAGE_MAX, locale) })}`}
          error={length > SOUVENIR_MESSAGE_MAX ? t("admin.souvenir.messageTooLong", { max: formatNumber(SOUVENIR_MESSAGE_MAX, locale) }) : undefined}
        >
          {(field) => <Textarea {...field} rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={t("admin.souvenir.messagePlaceholder")} />}
        </Field>
        <Field label={t("admin.souvenir.size")} hint={t("admin.souvenir.sizeHint", { min: SOUVENIR_SIZE.min, max: SOUVENIR_SIZE.max })} error={sizeValid ? undefined : t("admin.souvenir.sizeInvalid", { min: SOUVENIR_SIZE.min, max: SOUVENIR_SIZE.max })}>
          {(field) => <Input {...field} type="number" inputMode="numeric" min={SOUVENIR_SIZE.min} max={SOUVENIR_SIZE.max} value={size} onChange={(e) => setSize(e.target.value)} className="max-w-32" />}
        </Field>
        <Switch label={t("admin.souvenir.videos")} hint={t("admin.souvenir.videosHint")} checked={videos} onChange={setVideos} />
        <Switch label={t("admin.souvenir.autoSend")} hint={t("admin.souvenir.autoSendHint")} checked={autoSend} onChange={setAutoSend} />
        {!state.collectGuestEmails && !autoSend && <p className="text-sm text-ink-muted">{t("admin.souvenir.collectOff")}</p>}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" loading={pending} disabled={!dirty}>
          {t("admin.souvenir.saveSettings")}
        </Button>
      </form>
    </section>
  );
}
