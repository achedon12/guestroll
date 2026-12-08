import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { I18nProvider } from "@/components/I18nProvider";
import { LanguagePicker } from "@/components/LanguagePicker";
import { ForgetEmail } from "@/components/shared/ForgetEmail";
import { ThemeToggle } from "@/components/ThemeToggle";
import { config } from "@/lib/config";
import { getContactById, readContactToken } from "@/lib/contacts";
import { getEventById } from "@/lib/events";
import { messages } from "@/lib/i18n/messages";
import { getChosenLocale } from "@/lib/i18n/server";
import { getLocale } from "@/lib/i18n/server";
import { getTheme } from "@/lib/theme/server";

export const dynamic = "force-dynamic";

// Not the event's name: the link may be forwarded, or previewed by a chat app.
// "same-origin", not "no-referrer": with that, browsers send `Origin: null` on
// the plain form's post, which the same-origin check refuses. The token still
// never leaves the site in a Referer.
export const metadata: Metadata = { title: config.appName, robots: { index: false, follow: false }, referrer: "same-origin" };

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ refused?: string }> };

/** Where the "delete my email address" link of a guest's email leads: one button, nothing deleted by opening it. */
export default async function UnsubscribePage({ params, searchParams }: Props) {
  const [{ token }, { refused }] = await Promise.all([params, searchParams]);
  const id = readContactToken(token);
  if (!id) notFound();
  const contact = getContactById(id);
  const event = contact ? getEventById(contact.eventId) : undefined;
  // The language the guest left their address in, unless they pick another one here.
  const [chosen, fallback, theme] = await Promise.all([getChosenLocale(), getLocale(event?.defaultLocale), getTheme()]);
  const locale = chosen ?? contact?.locale ?? fallback;

  return (
    <I18nProvider locale={locale} messages={messages[locale]}>
      <main lang={locale} className="mx-auto flex min-h-dvh max-w-xl flex-col gap-8 px-5 pt-[max(3rem,env(safe-area-inset-top))] pb-10">
        <ForgetEmail token={token} event={event?.name ?? null} stored={contact !== undefined} refused={refused !== undefined} />
        <footer className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-4 text-xs text-ink-faint">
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
