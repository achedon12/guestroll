"use client";

import { useT } from "@/components/I18nProvider";
import { EventHeader } from "@/components/guest/EventHeader";
import { LookFrame } from "@/components/guestPage/Look";
import { cn, SegmentedControl } from "@/components/ui";
import type { Locale } from "@/lib/constants";
import type { AdminEvent } from "@/lib/events";
import { pageLook } from "@/lib/guestPage/look";
import type { GuestPageStyle } from "@/lib/guestPage/style";
import { useState } from "react";

const WIDTH = 360;
const HEIGHT = 740;
const SCALE = 0.62;

/**
 * The guest page on a phone, drawn by the same components as the real one
 * (EventHeader, LookFrame) from the form's unsaved values, in the light and the
 * dark theme. The page's own font files and pictures, nothing simulated.
 */
export function GuestPagePreview({ event, style, locale }: { event: AdminEvent; style: GuestPageStyle; locale: Locale }) {
  const t = useT();
  // Both phones side by side on a wide screen; one at a time, picked here, on a narrow one.
  const [shown, setShown] = useState<"light" | "dark">("light");
  const look = pageLook(style, locale, `/api/e/${event.slug}/page-image`, { force: true });
  const button = look?.texts.button ?? (event.captureMode === "picker" ? t(event.allowVideos ? "guest.pickMedia" : "guest.pickPhotos") : t("guest.takePhoto"));

  const phone = (theme: "light" | "dark") => (
    <figure key={theme} className={cn("space-y-2", theme !== shown && "hidden sm:block")}>
      <div className="rounded-[1.75rem] bg-device p-2 shadow-device" style={{ width: WIDTH * SCALE + 16 }}>
        <div className="overflow-hidden rounded-[1.25rem]" style={{ width: WIDTH * SCALE, height: HEIGHT * SCALE }}>
          {/* inert: a picture of the page, not a second form to tab through. */}
          <div inert className={`theme-${theme} origin-top-left`} style={{ width: WIDTH, height: HEIGHT, transform: `scale(${SCALE})` }} data-preview={theme}>
            <LookFrame look={look} color={event.accentColor} className="h-full overflow-hidden">
              <main lang={locale} className="flex flex-col gap-8 px-5 pt-8 pb-10">
                <EventHeader event={event} locale={locale} look={look} cardAlt={t("guest.invitation")} sizes={`${WIDTH}px`} />
                <section className="rounded-camera bg-accent px-5 pt-5 pb-7 text-accent-ink">
                  <div className="mt-6 flex flex-col items-center gap-3">
                    <span className="grid size-20 place-items-center rounded-full border-4 border-current/80">
                      <span className="size-14 rounded-full bg-current/15" />
                    </span>
                    <span className="text-base font-semibold">{button}</span>
                  </div>
                </section>
                <h2 className="text-xl font-bold tracking-tight">{t("guest.yourPhotos")}</h2>
              </main>
            </LookFrame>
          </div>
        </div>
      </div>
      <figcaption className="text-center text-xs text-ink-muted">{t(theme === "light" ? "common.themes.light" : "common.themes.dark")}</figcaption>
    </figure>
  );

  return (
    <div className="space-y-3">
      <div className="sm:hidden">
        <SegmentedControl composite name={t("admin.guestPage.previewTheme")} value={shown} options={["light", "dark"] as const} onChange={setShown} label={(v) => t(`common.themes.${v}`)} />
      </div>
      <div className="flex flex-wrap justify-center gap-4">{(["light", "dark"] as const).map(phone)}</div>
    </div>
  );
}
