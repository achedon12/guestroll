"use client";

import { BookOpen, Download, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { Badge, Button, Card, CardTitle, cn, Select, SegmentedControl, Switch, useConfirm } from "@/components/ui";
import { api, ApiError } from "@/lib/client/api";
import { BOOK_FORMATS, type BookFormat } from "@/lib/book/layout";
import type { BookOptions, BookScope } from "@/lib/book/options";
import type { PhotoBookDto } from "@/lib/book";
import type { PhotoDto } from "@/lib/photos";
import { NO_MOMENT } from "@/lib/moments";
import { pluralSuffix } from "@/lib/i18n/plural";
import { errorText } from "@/lib/i18n/errors";
import { DownloadButton } from "./DownloadButton";
import { useAction, useReportError } from "./useAction";

interface PhotoBookCardProps {
  eventId: string;
  /** The programme's moments, earliest first: one section each. */
  moments: { id: string; label: string }[];
  hasFavorites: boolean;
  hasSouvenir: boolean;
  /** The guestbook holds a visible written message. */
  hasMessages: boolean;
  initial: PhotoBookDto[];
}

const formatBytes = (n: number, locale: string) =>
  n >= 1e9 ? `${(n / 1e9).toLocaleString(locale, { maximumFractionDigits: 1 })} GB` : `${Math.max(1, Math.round(n / 1e6)).toLocaleString(locale)} MB`;

/**
 * A book to print: a cover, a section per moment, photos laid out 1 to 4 per
 * page, never cropped. Written in the background (an album of 2,000 photos
 * takes a few minutes), then downloaded from here.
 */
export function PhotoBookCard({ eventId, moments, hasFavorites, hasSouvenir, hasMessages, initial }: PhotoBookCardProps) {
  const t = useT();
  const locale = useLocale();
  const ids = useId();
  const confirm = useConfirm();
  const report = useReportError();
  const { run, pending } = useAction();
  const [books, setBooks] = useState(initial);
  const [scope, setScope] = useState<BookScope>("visible");
  const [format, setFormat] = useState<BookFormat>("a4-portrait");
  // Every moment ticked: a book of the whole event. Unticked ones are left out.
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [bleed, setBleed] = useState(false);
  const [captions, setCaptions] = useState(true);
  const [guestbook, setGuestbook] = useState(false);
  const [cover, setCover] = useState<string>("");
  const [favorites, setFavorites] = useState<PhotoDto[] | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  const scopes: BookScope[] = ["visible", ...(hasFavorites ? (["favorites"] as const) : []), ...(hasSouvenir ? (["souvenir"] as const) : [])];
  const sections = moments.length > 0 ? [...moments, { id: NO_MOMENT, label: t("admin.moments.none") }] : [];
  const active = books.some((b) => b.status === "pending" || b.status === "running");

  const load = useCallback(() => api<{ books: PhotoBookDto[] }>(`/api/admin/events/${eventId}/books`).then((r) => setBooks(r.books)).catch(report), [eventId, report]);
  // Follow the progress while a book is being written; nothing to poll otherwise.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void load(), 1_500);
    return () => clearInterval(timer);
  }, [active, load]);

  // The cover is picked among the favorites, loaded once: most events have a few dozen.
  useEffect(() => {
    if (!hasFavorites) return;
    let live = true;
    api<{ photos: PhotoDto[] }>(`/api/admin/events/${eventId}/photos?favorites=1&status=visible`)
      .then((r) => live && setFavorites(r.photos.filter((p) => !p.video).slice(0, 24)))
      .catch(() => live && setFavorites([]));
    return () => {
      live = false;
    };
  }, [eventId, hasFavorites]);

  async function create() {
    setError("");
    const options: Omit<BookOptions, "locale"> & { locale: string } = {
      scope,
      format,
      bleed,
      captions,
      guestbook: hasMessages && guestbook,
      coverPhotoId: cover || null,
      moments: sections.length > 0 && skipped.size > 0 ? sections.filter((s) => !skipped.has(s.id)).map((s) => s.id) : [],
      locale,
    };
    if (sections.length > 0 && skipped.size === sections.length) return setError(t("admin.book.noMoment"));
    setCreating(true);
    try {
      const { book } = await api<{ book: PhotoBookDto }>(`/api/admin/events/${eventId}/books`, { body: options });
      setBooks((list) => [book, ...list]);
    } catch (cause) {
      const code = cause instanceof ApiError ? cause.code : undefined;
      // An empty selection and a full shelf get their own words; the rest, the usual ones.
      setError(code === "not_found" ? t("admin.book.empty") : code === "rate_limited" ? t("admin.book.tooMany") : errorText(t, code));
    } finally {
      setCreating(false);
    }
  }

  async function remove(book: PhotoBookDto) {
    const running = book.status === "pending" || book.status === "running";
    const ok = await confirm({ title: t(running ? "admin.book.cancelTitle" : "admin.book.deleteTitle"), body: t("admin.book.deleteBody"), confirmLabel: t(running ? "admin.book.cancel" : "admin.book.delete"), tone: "danger" });
    if (!ok) return;
    const res = await run(() => api(`/api/admin/events/${eventId}/books/${book.id}`, { method: "DELETE" }));
    if (res.ok) setBooks((list) => list.filter((b) => b.id !== book.id));
  }

  const summary = (b: PhotoBookDto) =>
    [
      t(`admin.book.formats.${b.options.format}`),
      t(`admin.book.scopes.${b.options.scope}`),
      ...(b.pages ? [t(`admin.book.pages${pluralSuffix(locale, b.pages)}`, { n: b.pages.toLocaleString(locale) })] : []),
      ...(b.bytes ? [formatBytes(b.bytes, locale)] : []),
    ].join(" · ");

  return (
    <Card role="group" aria-labelledby={`${ids}-title`} className="space-y-5">
      <div className="space-y-1">
        <CardTitle as="h3" id={`${ids}-title`}>
          {t("admin.book.title")}
        </CardTitle>
        <p className="max-w-prose text-sm text-ink-muted">{t("admin.book.hint")}</p>
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {/* Without favorites or a souvenir album, "all published" is the only choice: nothing to pick. */}
        {scopes.length > 1 && (
          <div className="space-y-1.5">
            <p className="text-sm font-medium">{t("admin.album.photos")}</p>
            <SegmentedControl composite fit name={t("admin.album.photos")} value={scope} options={scopes} onChange={setScope} label={(s) => t(`admin.book.scopes.${s}`)} />
          </div>
        )}
        <label className="block space-y-1.5 text-sm">
          <span className="font-medium">{t("admin.book.format")}</span>
          <Select value={format} onChange={(e) => setFormat(e.target.value as BookFormat)}>
            {BOOK_FORMATS.map((f) => (
              <option key={f} value={f}>
                {t(`admin.book.formats.${f}`)}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {sections.length > 0 && (
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-sm font-medium">{t("admin.book.moments")}</legend>
          <div className="flex flex-wrap gap-2">
            {sections.map((m) => {
              const on = !skipped.has(m.id);
              return (
                <label key={m.id} className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-4 text-sm font-medium ring-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink", on ? "bg-ink text-canvas ring-ink" : "bg-surface text-ink ring-line-2")}>
                  <input
                    type="checkbox"
                    className="size-4 accent-current"
                    checked={on}
                    onChange={() =>
                      setSkipped((set) => {
                        const next = new Set(set);
                        if (on) next.add(m.id);
                        else next.delete(m.id);
                        return next;
                      })
                    }
                  />
                  {m.label}
                </label>
              );
            })}
          </div>
          <p className="text-xs text-ink-muted">{t("admin.book.momentsHint")}</p>
        </fieldset>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Switch label={t("admin.book.captions")} hint={t("admin.book.captionsHint")} checked={captions} onChange={setCaptions} />
        <Switch label={t("admin.book.bleed")} hint={t("admin.book.bleedHint")} checked={bleed} onChange={setBleed} />
        {hasMessages && <Switch label={t("admin.book.guestbook")} hint={t("admin.book.guestbookHint")} checked={guestbook} onChange={setGuestbook} />}
      </div>

      {favorites && favorites.length > 0 && (
        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-sm font-medium">{t("admin.book.cover")}</legend>
          <div className="flex flex-wrap gap-2">
            <label className={cn("grid size-16 cursor-pointer place-items-center rounded-lg px-1 text-center text-xs font-medium ring-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink", cover === "" ? "ring-2 ring-ink" : "ring-line-2")}>
              <input type="radio" name={`${ids}-cover`} className="sr-only" checked={cover === ""} onChange={() => setCover("")} />
              {t("admin.book.coverAuto")}
            </label>
            {favorites.map((p, i) => (
              <label key={p.id} className={cn("relative size-16 cursor-pointer overflow-hidden rounded-lg ring-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink", cover === p.id ? "ring-2 ring-ink" : "ring-line-2")}>
                <input type="radio" name={`${ids}-cover`} className="sr-only" checked={cover === p.id} onChange={() => setCover(p.id)} aria-label={t("admin.book.coverN", { n: i + 1 })} />
                {/* eslint-disable-next-line @next/next/no-img-element -- the media route checks access; next/image would cache it */}
                <img src={`/api/media/${p.id}?v=thumb`} alt="" width={64} height={64} loading="lazy" className="size-full object-cover" />
              </label>
            ))}
          </div>
          <p className="text-xs text-ink-muted">{t("admin.book.coverHint")}</p>
        </fieldset>
      )}

      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <Button variant="secondary" onClick={create} loading={creating} disabled={active || pending}>
        <BookOpen className="size-4" aria-hidden />
        {t("admin.book.create")}
      </Button>
      {active && <p className="text-xs text-ink-muted">{t("admin.book.oneAtATime")}</p>}

      {books.length > 0 && (
        <ul aria-label={t("admin.book.listLabel")} className="divide-y divide-line rounded-lg text-sm ring-1 ring-line">
          {books.map((b) => {
            const running = b.status === "pending" || b.status === "running";
            return (
              <li key={b.id} className="space-y-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge tone={b.status === "done" ? "ok" : b.status === "failed" ? "danger" : "neutral"}>{t(`admin.book.status.${b.status}`)}</Badge>
                    <span className="text-ink-muted">{summary(b)}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {b.status === "done" && (
                      <DownloadButton href={`/api/admin/events/${eventId}/books/${b.id}`} preparing={t("admin.downloadState.preparingPdf")} size="sm" messages={{ not_found: t("admin.book.missing") }}>
                        <Download className="size-4" aria-hidden />
                        {t("admin.book.download")}
                      </DownloadButton>
                    )}
                    <Button variant="ghost" size="sm" className="min-h-11 min-w-11" onClick={() => remove(b)} aria-label={t(running ? "admin.book.cancel" : "admin.book.delete")}>
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </div>
                </div>
                {running && (
                  <div className="space-y-1">
                    <p className="tabular-nums text-ink-muted" aria-live="polite">
                      {t("admin.book.progress", { done: b.done.toLocaleString(locale), total: b.total.toLocaleString(locale) })}
                    </p>
                    <div className="h-1.5 rounded-sm bg-sunken" role="progressbar" aria-label={t("admin.book.progressLabel")} aria-valuemin={0} aria-valuemax={b.total} aria-valuenow={b.done}>
                      <div className="h-full rounded-sm bg-ink transition-[width]" style={{ width: `${b.total ? (b.done / b.total) * 100 : 0}%` }} />
                    </div>
                  </div>
                )}
                {b.error && <p className="text-danger">{b.error}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

