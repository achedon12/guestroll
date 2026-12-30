"use client";

import { EyeOff, Heart, MapPin, ScanFace, Users, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/components/I18nProvider";
import { CaptureHost } from "@/components/upload/CaptureHost";
import { Button, EmptyState, SegmentedControl } from "@/components/ui";
import type { PublicEvent } from "@/lib/events";
import type { PhotoDto } from "@/lib/photos";
import { GuestbookCard } from "@/components/guestbook/GuestbookCard";
import type { MessageDto } from "@/lib/messages";
import { CaptionDialog } from "./CaptionDialog";
import { GuestContactCard } from "./GuestContactCard";
import { Lightbox } from "./Lightbox";
import { NamePrompt } from "./NamePrompt";
import { mediaUrl, PhotoGrid } from "./PhotoGrid";
import { captionFields, sendCaption } from "./sendCaption";
import { useHearts } from "./useHearts";
import { MomentChips } from "@/components/shared/MomentChips";
import { errorText } from "@/lib/i18n/errors";
import { pluralSuffix } from "@/lib/i18n/plural";
import type { Locale } from "@/lib/constants";

// "Find my photos": its code is only fetched when a guest opens it.
const FaceSearchDialog = dynamic(() => import("./FaceSearchDialog"), { ssr: false });

interface GuestAppProps {
  event: PublicEvent;
  guestName: string | null;
  initialPhotos: PhotoDto[];
  initialCursor: number | null;
  closedReason: "closed" | "full" | "quota" | null;
  remaining: number | null;
  sentCount: number;
  contactEmail: string | null;
  locale: string;
  initialMessages: MessageDto[];
  /**
   * The place (table) the guest is at: from the QR code just scanned, or the
   * last one this phone scanned for the event; null without one. `remember`:
   * a new one, for the browser to store in the guest's cookie.
   */
  spot: { id: string; label: string; remember?: boolean } | null;
}

// Only events with a game on fetch it: every other guest page stays as light as before.
const GamesCard = dynamic(() => import("@/components/games/GamesCard").then((m) => m.GamesCard), { ssr: false });

const skipKey = (slug: string) => `guestroll:skip-name:${slug}`;
/** Where pages kept the place before the guest's cookie did. */
const legacySpotKey = (slug: string) => `guestroll:spot:${slug}`;

export function GuestApp({ event, guestName, initialPhotos, initialCursor, closedReason, remaining: initialRemaining, sentCount, contactEmail, locale, initialMessages, spot: scanned }: GuestAppProps) {
  const t = useT();
  const [name, setName] = useState(guestName);
  // A name the hosts require is asked at once, with no way to skip it: nothing can be sent before.
  const [askName, setAskName] = useState(event.requireGuestName && !guestName);
  const [photos, setPhotos] = useState(initialPhotos);
  const [cursor, setCursor] = useState(initialCursor);
  const [loadingMore, setLoadingMore] = useState(false);
  const [remaining, setRemaining] = useState(initialRemaining);
  const [sent, setSent] = useState(sentCount);
  const [open, setOpen] = useState<number | null>(null);
  // The shared album: loaded the first time the guest opens it.
  const [view, setView] = useState<"mine" | "all" | "found">("mine");
  const [album, setAlbum] = useState<{ photos: PhotoDto[]; cursor: number | null } | null>(null);
  // The shared album's moment filter, once the hosts wrote a programme ("" is every moment).
  const [momentId, setMomentId] = useState("");
  const momentRef = useRef("");
  // "Find my photos": the dialog, and the photos the last search found (shown in place of the album).
  const [finding, setFinding] = useState(false);
  const [found, setFound] = useState<PhotoDto[]>([]);
  // From the photos loaded so far: a guest with hundreds of photos may see a tick appear only after "Load more".
  const doneChallenges = useMemo(() => new Set(photos.map((p) => p.challengeId).filter((id): id is string => Boolean(id))), [photos]);

  // The table this phone is at: the code just scanned, or the last one, kept in the
  // guest's cookie so photos and messages sent after reopening the page without the
  // code's parameter still say where they come from.
  const [carried, setCarried] = useState<{ id: string; label: string } | null>(null);
  const spot = scanned ?? carried;
  useEffect(() => {
    const remember = (at: string) =>
      fetch(`/api/e/${event.slug}/spot`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ at }) })
        .then((res) => (res.ok ? (res.json() as Promise<{ spot: { id: string; label: string } | null }>) : null))
        .catch(() => null);
    if (scanned?.remember) {
      void remember(scanned.id);
      return;
    }
    if (scanned) return;
    // Pages before the cookie kept the place in this browser: carried over once.
    let legacy: string | undefined;
    try {
      const stored = JSON.parse(localStorage.getItem(legacySpotKey(event.slug)) ?? "null") as { id?: unknown } | null;
      localStorage.removeItem(legacySpotKey(event.slug));
      if (typeof stored?.id === "string") legacy = stored.id;
    } catch {}
    if (legacy) void remember(legacy).then((data) => data?.spot && setCarried(data.spot));
  }, [scanned, event.slug]);

  useEffect(() => {
    if (!event.askGuestName || event.requireGuestName || guestName) return;
    let skipped = false;
    try {
      skipped = localStorage.getItem(skipKey(event.slug)) === "1";
    } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
    if (!skipped) setAskName(true);
  }, [event.askGuestName, event.requireGuestName, event.slug, guestName]);

  // What the page already shows and counts: a resend whose first answer was lost
  // comes back with a photo the server had, often already listed from the last visit.
  const listed = useRef(photos);
  useEffect(() => {
    listed.current = photos;
  }, [photos]);
  const added = useRef(new Set<string>());

  const onUploaded = useCallback((uploaded: PhotoDto) => {
    // Hidden since (the hosts moderated it before the resend): not the guest's to see, nor counted.
    if (uploaded.status === "hidden") return;
    if (added.current.has(uploaded.id) || listed.current.some((p) => p.id === uploaded.id)) return;
    added.current.add(uploaded.id);
    // A new visible photo can take hearts at once (a resend's real count comes with the next page).
    const photo = event.reactions && uploaded.status === "visible" && uploaded.reactions === undefined ? { ...uploaded, reactions: 0, reacted: false } : uploaded;
    setPhotos((list) => [photo, ...list]);
    // Filtered on a moment, the new photo may belong to another: the next load sorts it.
    setAlbum((a) => (a && photo.status === "visible" && !momentRef.current ? { ...a, photos: [photo, ...a.photos] } : a));
    setRemaining((n) => (n === null ? null : Math.max(n - 1, 0)));
    setSent((n) => n + 1);
  }, [event.reactions]);

  // A photo can be in both lists (the guest's own, in the shared album too): its heart changes in both.
  const patchPhoto = useCallback((id: string, change: Partial<PhotoDto>) => {
    const apply = (list: PhotoDto[]) => list.map((p) => (p.id === id ? { ...p, ...change } : p));
    setPhotos(apply);
    setAlbum((a) => (a ? { ...a, photos: apply(a.photos) } : a));
    setFound(apply);
  }, []);
  const hearts = useHearts(event.slug, patchPhoto, t);
  // The hosts can lock deletions while the page is open: the server's refusal hides the button then.
  const [deletion, setDeletion] = useState(event.deletion);
  // Said on the photo it was about only: moving on to another one leaves it behind.
  const [deleteError, setDeleteError] = useState<{ id: string; text: string } | null>(null);
  // The guest's own photo whose caption they're writing, from the viewer.
  const [captioning, setCaptioning] = useState<PhotoDto | null>(null);
  const onPhotoChange = useCallback((photo: PhotoDto) => patchPhoto(photo.id, captionFields(photo)), [patchPhoto]);

  async function fetchPage(scope: "mine" | "all", before: number | null) {
    const query = new URLSearchParams(scope === "all" ? { scope: "all" } : {});
    if (scope === "all" && momentRef.current) query.set("moment", momentRef.current);
    if (before !== null) query.set("before", String(before));
    const res = await fetch(`/api/e/${event.slug}/photos?${query}`).catch(() => null);
    return res?.ok ? ((await res.json()) as { photos: PhotoDto[]; nextCursor: number | null }) : null;
  }

  const merge = (list: PhotoDto[], more: PhotoDto[]) => [...list, ...more.filter((p) => !list.some((q) => q.id === p.id))];

  async function loadMore() {
    setLoadingMore(true);
    if (view === "all" && album && album.cursor !== null) {
      const data = await fetchPage("all", album.cursor);
      if (data) setAlbum({ photos: merge(album.photos, data.photos), cursor: data.nextCursor });
    } else if (view === "mine" && cursor !== null) {
      const data = await fetchPage("mine", cursor);
      if (data) {
        setPhotos((list) => merge(list, data.photos));
        setCursor(data.nextCursor);
      }
    }
    setLoadingMore(false);
  }

  async function showView(next: "mine" | "all" | "found") {
    setView(next);
    setOpen(null);
    if (next === "all" && !album) {
      setLoadingMore(true);
      const data = await fetchPage("all", null);
      setAlbum(data ? { photos: data.photos, cursor: data.nextCursor } : { photos: [], cursor: null });
      setLoadingMore(false);
    }
  }

  async function pickMoment(id: string) {
    setMomentId(id);
    momentRef.current = id;
    setOpen(null);
    setLoadingMore(true);
    const data = await fetchPage("all", null);
    // Another chip was picked meanwhile: its answer owns the grid.
    if (momentRef.current !== id) return;
    setAlbum(data ? { photos: data.photos, cursor: data.nextCursor } : { photos: [], cursor: null });
    setLoadingMore(false);
  }

  const shown = view === "found" ? found : view === "all" ? (album?.photos ?? []) : photos;
  const shownCursor = view === "found" ? null : view === "all" ? (album?.cursor ?? null) : cursor;

  if (askName) {
    return (
      <NamePrompt
        slug={event.slug}
        initial={name ?? ""}
        required={event.requireGuestName}
        onCancel={event.requireGuestName && name ? () => setAskName(false) : undefined}
        onDone={(value) => {
          if (value) setName(value);
          else
            try {
              localStorage.setItem(skipKey(event.slug), "1");
            } catch {}
          setAskName(false);
        }}
      />
    );
  }

  return (
    <div className="space-y-9">
      {/* First: the column's spacing goes to the boxes after it (a closed dialog has none), and its last child keeps none. */}
      {event.captions && (
        <CaptionDialog
          open={captioning !== null}
          preview={captioning ? mediaUrl(captioning.id, "thumb") : ""}
          initial={captioning?.caption ?? ""}
          reviewed={event.moderation === "pre" || closedReason === "closed"}
          onClose={() => setCaptioning(null)}
          onSave={async (caption) => {
            if (!captioning) return null;
            const saved = await sendCaption(event.slug, captioning.id, caption);
            if (!saved.ok) return saved.error;
            onPhotoChange(saved.photo);
            return null;
          }}
        />
      )}
      <CaptureHost event={event} spotId={spot?.id ?? null} doneChallenges={doneChallenges} closedReason={closedReason} remaining={remaining} sent={sent} onUploaded={onUploaded} onPhotoChange={onPhotoChange} listed={(id) => photos.find((p) => p.id === id)} />
      {spot && (
        <p className="-mt-6 flex items-center gap-1.5 text-sm text-ink-muted">
          <MapPin className="size-3.5 shrink-0" aria-hidden />
          {t("guest.spot", { spot: spot.label })}
        </p>
      )}

      {event.faceSearch && (
        <section className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl bg-surface p-4 ring-1 ring-line">
          <ScanFace className="size-7 shrink-0 text-ink-muted" aria-hidden />
          <div className="min-w-0 flex-1 basis-48 space-y-0.5">
            <h2 className="text-lg font-bold tracking-tight">{t("faces.title")}</h2>
            <p className="text-[15px] text-pretty text-ink-soft">{t("faces.lead")}</p>
            <p className="text-xs text-ink-muted">{t("faces.optional")}</p>
          </div>
          <Button variant="secondary" onClick={() => setFinding(true)}>
            {t("faces.open")}
          </Button>
          {finding && (
            <FaceSearchDialog
              slug={event.slug}
              keepDays={event.faceSearch.keepDays}
              onClose={() => setFinding(false)}
              onFound={(list) => {
                setFound(list);
                setFinding(false);
                setOpen(null);
                setView("found");
              }}
            />
          )}
        </section>
      )}

      <section className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-xl font-bold tracking-tight">
            {view === "found" ? t(`faces.found${pluralSuffix(locale as Locale, found.length)}`, { n: found.length }) : view === "all" ? t("guest.albumTitle") : t("guest.yourPhotos")}
          </h2>
          <p className="flex items-center gap-1.5 text-sm text-ink-muted">
            {event.sharedAlbum === "off" ? <EyeOff className="size-3.5 shrink-0" aria-hidden /> : <Users className="size-3.5 shrink-0" aria-hidden />}
            {event.sharedAlbum === "off" ? t("guest.privateNotice") : event.albumShared ? t("guest.sharedNotice") : t("guest.sharedLaterNotice")}
          </p>
          {event.reactions && (
            <p className="flex items-center gap-1.5 text-sm text-ink-muted">
              <Heart className="size-3.5 shrink-0" aria-hidden />
              {t("guest.reactions.hint")}
            </p>
          )}
        </div>

        {view === "found" ? (
          <Button variant="secondary" size="sm" onClick={() => showView("all")}>
            <X className="size-4" aria-hidden />
            {t("faces.close")}
          </Button>
        ) : event.albumShared && (
          <SegmentedControl
            role="tabs"
            name={t("guest.albumTitle")}
            value={view}
            options={["mine", "all"] as const}
            onChange={showView}
            label={(v) => (v === "mine" ? t("guest.yourPhotos") : t("guest.albumTitle"))}
          />
        )}
        {view === "all" && <MomentChips moments={event.moments} value={momentId} onChange={pickMoment} />}

        {shown.length === 0 ? (
          <EmptyState>{view === "found" ? t("faces.none") : view === "all" ? (loadingMore ? t("common.loading") : t("guest.emptyAlbum")) : t("guest.emptyMine")}</EmptyState>
        ) : (
          <>
            <PhotoGrid photos={shown} onOpen={setOpen} onReact={event.reactions ? (photo) => hearts.react(photo) : undefined} />
            {view === "mine" && <p className="text-sm text-ink-muted">{t(deletion ? "guest.deleteHint" : "guest.deleteOffHint")}</p>}
          </>
        )}

        {/* Said after each heart; the button's name carries the count. */}
        <p role="status" className="sr-only">
          {hearts.said}
        </p>
        {hearts.error && open === null && (
          <p role="alert" className="text-sm font-medium text-danger">
            {hearts.error}
          </p>
        )}

        {shownCursor !== null && (
          <div className="flex justify-center">
            <Button variant="secondary" onClick={loadMore} loading={loadingMore}>
              {t("common.loadMore")}
            </Button>
          </div>
        )}
      </section>

      {(event.games.bingo || event.games.leaderboard || event.games.vote) && <GamesCard slug={event.slug} refresh={sent} named={Boolean(name)} />}

      {event.guestbookEnabled && (
        <GuestbookCard slug={event.slug} voice={event.guestbookVoice} locale={locale} initialMessages={initialMessages} disabled={closedReason === "closed"} />
      )}

      {event.collectGuestEmails && <GuestContactCard slug={event.slug} initialEmail={contactEmail} />}

      {event.askGuestName && name && (
        <p className="text-sm text-ink-muted">
          {t("guest.signedAs", { name })}{" "}
          <button type="button" onClick={() => setAskName(true)} className="font-medium text-ink underline underline-offset-2">
            {t("guest.changeName")}
          </button>
        </p>
      )}

      {open !== null && (
        <Lightbox
          photos={shown}
          index={open}
          onIndex={setOpen}
          canDownload={(p) => p.mine}
          onReact={event.reactions ? hearts.react : undefined}
          reactError={hearts.error}
          reactSaid={hearts.said}
          onCaption={event.captions ? setCaptioning : undefined}
          deleteError={deleteError?.id === shown[open]?.id ? deleteError.text : null}
          onDelete={deletion ? async (photo) => {
            setDeleteError(null);
            const res = await fetch(`/api/e/${event.slug}/photos/${photo.id}`, { method: "DELETE" }).catch(() => null);
            if (!res?.ok) {
              const body = (await res?.json().catch(() => null)) as { error?: string } | null;
              // Turned off since the page loaded: no more delete button, and the guest is told why.
              if (body?.error === "deletion_off") setDeletion(false);
              setDeleteError({ id: photo.id, text: errorText(t, body?.error) });
              return;
            }
            setPhotos((list) => list.filter((p) => p.id !== photo.id));
            setAlbum((a) => (a ? { ...a, photos: a.photos.filter((p) => p.id !== photo.id) } : a));
            setFound((list) => list.filter((p) => p.id !== photo.id));
            // A deleted photo gives its slot back when there's a per-guest limit.
            setRemaining((n) => (n === null ? null : n + 1));
            setSent((n) => Math.max(n - 1, 0));
            setOpen(shown.length > 1 ? Math.min(open, shown.length - 2) : null);
          } : undefined}
        />
      )}
    </div>
  );
}
