import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LookFrame } from "@/components/guestPage/Look";
import { EventHeader } from "@/components/guest/EventHeader";
import { I18nProvider } from "@/components/I18nProvider";
import { LanguagePicker } from "@/components/LanguagePicker";
import { ShareUnlock } from "@/components/shared/ShareUnlock";
import { SharedGallery } from "@/components/shared/SharedGallery";
import { ThemeToggle } from "@/components/ThemeToggle";
import { config } from "@/lib/config";
import { toPublicEvent } from "@/lib/events";
import { messages } from "@/lib/i18n/messages";
import { getLocale } from "@/lib/i18n/server";
import { countVisiblePhotos, listPhotos, toPhotoDto } from "@/lib/photos";
import { listMessages, toMessageDto } from "@/lib/messages";
import { SharedGuestbook } from "@/components/shared/SharedGuestbook";
import { resolveShare } from "@/lib/shareAccess";
import { SouvenirGallery } from "@/components/shared/SouvenirGallery";
import { reactionsOpen } from "@/lib/policy";
import { souvenirPhotoDtos } from "@/lib/souvenir/page";
import { getTheme } from "@/lib/theme/server";
import { pageLook } from "@/lib/guestPage/look";
import { readGuestPage } from "@/lib/guestPage/style";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }> };

// The event name stays out of the title: a link preview must not reveal it before the password.
export const metadata: Metadata = { title: config.appName, robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function SharedAlbumPage({ params }: Props) {
  const { token } = await params;
  const access = await resolveShare(token);
  if (access.status === "missing") notFound();

  const { event, share } = access;
  const [locale, theme] = await Promise.all([getLocale(event.defaultLocale), getTheme()]);
  const publicEvent = toPublicEvent(event);
  // The hosts' style, without what's meant for the guests at the party (the
  // invitation, the button). A locked link shows the fonts only: no picture, as
  // no title, before the password.
  const style = readGuestPage(event.guestPage);
  const full = pageLook(style, locale, access.status === "open" ? `/api/g/${token}/page-image` : null);
  const look = full && { ...full, card: null, texts: { title: full.texts.title, subtitle: full.texts.subtitle, welcome: full.texts.welcome } };

  let body: React.ReactNode;
  if (access.status === "locked") {
    body = <ShareUnlock token={token} />;
  } else if (share.souvenir) {
    // The hosts' best of: their order, their words, no guestbook (it stays with the full album's links).
    body = <SouvenirGallery token={token} photos={souvenirPhotoDtos(event)} message={event.souvenirMessage} allowDownload={share.allowDownload} hearts={reactionsOpen(event)} moments={publicEvent.moments} />;
  } else {
    const rows = listPhotos(event, "album", { status: "visible", favorite: share.favoritesOnly, limit: 60 });
    const viewer = { admin: undefined, guestId: undefined };
    body = (
      <SharedGallery
        token={token}
        initialPhotos={rows.map((p) => ({ ...toPhotoDto(p, viewer, undefined, event), downloads: undefined }))}
        initialCursor={rows.length === 60 ? rows[rows.length - 1].createdAt : null}
        total={countVisiblePhotos(event.id, share.favoritesOnly)}
        allowDownload={share.allowDownload}
        challenges={publicEvent.challenges}
        moments={publicEvent.moments.map(({ id, label }) => ({ id, label }))}
      />
    );
    if (event.guestbookInGallery) {
      const book = listMessages(event, "book", { status: "visible", limit: 50 });
      body = (
        <>
          {body}
          <SharedGuestbook token={token} locale={locale} initialMessages={book.map((m) => toMessageDto(m, {}))} initialCursor={book.length === 50 ? book[book.length - 1].createdAt : null} />
        </>
      );
    }
  }

  return (
    <I18nProvider locale={locale} messages={messages[locale]}>
      <LookFrame look={look} color={event.accentColor} className="min-h-dvh">
        <main lang={locale} className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-8 px-5 pt-[max(2rem,env(safe-area-inset-top))] pb-10">
          {access.status === "open" && <EventHeader event={publicEvent} locale={locale} look={look} sizes="(min-width: 64rem) 64rem, 100vw" />}
          {body}
          <footer className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-4 text-xs text-ink-faint">
            <span>{config.appName}</span>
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
