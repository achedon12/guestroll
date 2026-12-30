import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LookFrame } from "@/components/guestPage/Look";
import { EventHeader } from "@/components/guest/EventHeader";
import { AutoJoin } from "@/components/guest/AutoJoin";
import { GuestApp } from "@/components/guest/GuestApp";
import { UnlockScreen } from "@/components/guest/UnlockScreen";
import { track } from "@/lib/activity";
import { getGuestSession } from "@/lib/auth/session";
import { boothDevice } from "@/lib/booth";
import { getViewer } from "@/lib/auth/viewer";
import { config } from "@/lib/config";
import { getGuestContact } from "@/lib/contacts";
import { getEventBySlug, toPublicEvent } from "@/lib/events";
import { getLocale } from "@/lib/i18n/server";
import { messages } from "@/lib/i18n/messages";
import { getTheme } from "@/lib/theme/server";
import { I18nProvider } from "@/components/I18nProvider";
import { LanguagePicker } from "@/components/LanguagePicker";
import { ThemeToggle } from "@/components/ThemeToggle";
import { countGuestPhotos, listPhotos, toPhotoDto } from "@/lib/photos";
import { listMessages, toMessageDto } from "@/lib/messages";
import { canEnterEvent, canJoinFreely, reactionsOpen, uploadState } from "@/lib/policy";
import { withReactions } from "@/lib/reactions";
import { SLUG_PATTERN } from "@/lib/security/ids";
import { currentSpot } from "@/lib/spots";
import { pageLook } from "@/lib/guestPage/look";
import { readGuestPage } from "@/lib/guestPage/style";
import { eventUsedBytes } from "@/lib/eventStorage";
import { withButtonText } from "@/lib/guestPage/messages";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ at?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const event = SLUG_PATTERN.test(slug) ? getEventBySlug(slug) : undefined;
  if (!event) return { title: config.appName };
  return { title: event.name, description: event.description || undefined, openGraph: { title: event.name, description: event.description || undefined } };
}

export default async function GuestPage({ params, searchParams }: Props) {
  const [{ slug }, { at }] = await Promise.all([params, searchParams]);
  const event = SLUG_PATTERN.test(slug) ? getEventBySlug(slug) : undefined;
  if (!event) notFound();

  const viewer = await getViewer();
  const guest = await getGuestSession();
  // A table's own QR code (`?at=`), checked against this event, or else the place this
  // phone scanned last: an unknown or deleted code is the plain event link.
  const spot = currentSpot(event.id, at, guest);
  // A new place to remember: the page can't set the cookie, the browser asks for it.
  const rememberSpot = spot !== undefined && !(Array.isArray(guest.spots) && guest.spots.includes(spot.id));
  track("view", event.id, viewer.guestId);
  const booth = boothDevice(event, guest);
  // The photo booth's browser on the guest page: no captions (a shared kiosk, see captionWrite).
  // Nor "find my photos": whoever stands at the kiosk next would see the last search.
  const publicEvent = { ...toPublicEvent(event), ...(booth ? { captions: false, faceSearch: null } : {}) };
  // The album's language can differ from the instance default: this page
  // provides its own messages instead of the root layout's.
  const [locale, theme] = await Promise.all([getLocale(event.defaultLocale), getTheme()]);
  // The hosts' own page, when they turned it on (null: the standard page, unchanged).
  const look = pageLook(readGuestPage(event.guestPage), locale, `/api/e/${event.slug}/page-image`);

  let body: React.ReactNode;
  if (!canEnterEvent(event, viewer)) {
    body = canJoinFreely(event) ? <AutoJoin slug={event.slug} /> : <UnlockScreen slug={event.slug} />;
  } else {
    // The guest page always shows the guest's view, even to a signed-in admin
    // testing it: their own photos only, never the whole album.
    const asGuest = { ...viewer, admin: undefined, booth };
    const uploaded = viewer.guestId ? countGuestPhotos(event.id, viewer.guestId) : 0;
    const state = uploadState(event, viewer, uploaded, undefined, event.maxStorageMb > 0 ? eventUsedBytes(event.id) : 0);
    const rows = listPhotos(event, asGuest, { limit: 48 });
    body = (
      <GuestApp
        event={publicEvent}
        guestName={guest.name ?? null}
        initialPhotos={reactionsOpen(event) ? withReactions(rows.map((p) => toPhotoDto(p, asGuest, undefined, event)), asGuest.guestId) : rows.map((p) => toPhotoDto(p, asGuest, undefined, event))}
        initialCursor={rows.length === 48 ? rows[rows.length - 1].createdAt : null}
        closedReason={state.open ? null : state.reason === "locked" ? "closed" : state.reason}
        remaining={event.maxPhotosPerGuest > 0 ? Math.max(event.maxPhotosPerGuest - uploaded, 0) : null}
        sentCount={uploaded}
        contactEmail={viewer.guestId && event.collectGuestEmails ? (getGuestContact(event.id, viewer.guestId)?.email ?? null) : null}
        locale={locale}
        initialMessages={event.guestbookEnabled ? listMessages(event, asGuest).map((m) => toMessageDto(m, asGuest)) : []}
        spot={spot ? { id: spot.id, label: spot.label, remember: rememberSpot } : null}
      />
    );
  }

  return (
    <I18nProvider locale={locale} messages={look?.texts.button ? withButtonText(messages[locale], look.texts.button, event.captureMode) : messages[locale]}>
    <LookFrame look={look} color={event.accentColor} className="min-h-dvh">
      <main lang={locale} className="mx-auto flex min-h-dvh max-w-xl flex-col gap-8 px-5 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2.5rem,env(safe-area-inset-bottom))]">
        <EventHeader event={publicEvent} locale={locale} look={look} cardAlt={messages[locale].guest.invitation} />
        {body}
        <footer className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-4 text-xs text-ink-faint">
          <a href="https://github.com/achedon12/guestroll" className="hover:text-ink-muted">
            {config.appName}
          </a>
          <span className="flex gap-2">
            <LanguagePicker current={locale} />
            <ThemeToggle initial={theme} />
          </span>
        </footer>
      </main>
    </LookFrame>
    </I18nProvider>
  );
}
