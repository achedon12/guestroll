import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { I18nProvider } from "@/components/I18nProvider";
import { LanguagePicker } from "@/components/LanguagePicker";
import { ThemeToggle } from "@/components/ThemeToggle";
import { PhotographerUpload } from "@/components/photographer/PhotographerUpload";
import { config } from "@/lib/config";
import { getEventById } from "@/lib/events";
import { messages } from "@/lib/i18n/messages";
import { getLocale, getT } from "@/lib/i18n/server";
import { getTheme } from "@/lib/theme/server";
import { getUploadLinkByToken, isUploadLinkActive } from "@/lib/uploadLinks";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ token: string }> };

// The event name stays out of the title: a link preview in a chat must not reveal it.
export const metadata: Metadata = { title: config.appName, robots: { index: false, follow: false }, referrer: "no-referrer" };

/** A photographer link's page: the event's name, who the photos are credited to, and the upload. Nothing else of the event. */
export default async function PhotographerPage({ params }: Props) {
  const { token } = await params;
  const link = getUploadLinkByToken(token);
  const event = link && isUploadLinkActive(link) ? getEventById(link.eventId) : undefined;
  if (!link || !event) notFound();

  const [locale, theme] = await Promise.all([getLocale(event.defaultLocale), getTheme()]);
  const t = await getT(event.defaultLocale);
  // Pre-moderation holds the photographer's photos too (see the upload route).
  const held = link.holdForReview || event.moderation === "pre";
  return (
    <I18nProvider locale={locale} messages={messages[locale]}>
      <main lang={locale} className="mx-auto flex min-h-dvh max-w-xl flex-col gap-6 px-5 pt-[max(2rem,env(safe-area-inset-top))] pb-10">
        <header className="space-y-2">
          <p className="text-sm text-ink-muted">{t("photographer.kicker")}</p>
          <h1 className="text-3xl font-extrabold tracking-tight text-balance">{event.name}</h1>
          <p className="text-ink-muted">{t("photographer.intro", { credit: link.credit })}</p>
          <p className="text-sm text-ink-muted">{t(held ? "photographer.heldNote" : "photographer.publishedNote")}</p>
        </header>
        <PhotographerUpload token={token} held={held} />
        <footer className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-4 text-xs text-ink-muted">
          <span>{config.appName}</span>
          <span className="flex gap-2">
            <LanguagePicker current={locale} />
            <ThemeToggle initial={theme} />
          </span>
        </footer>
      </main>
    </I18nProvider>
  );
}
