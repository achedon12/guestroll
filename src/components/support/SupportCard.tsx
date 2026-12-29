"use client";

import { Heart, MessageSquare } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { ADMIN_FOOTER_ID } from "@/components/admin/AdminFooter";
import { useT } from "@/components/I18nProvider";
import { buttonClass, cn } from "@/components/ui";
import { FEEDBACK_URL, type SupportLink } from "@/lib/support";
import { dismissSupportForever, dismissSupportLater, readSupportMemory, SUPPORT_STORAGE_KEY, supportCardAllowed, type SupportMoment } from "@/lib/supportPrompt";
import { SupportButtons } from "./SupportLinks";

/**
 * The admin's support card, at a moment of satisfaction (`supportCardMoment`
 * picked it on the server): one line of thanks, a button per platform,
 * "Later" (14 days) and "Don't show again". Once an event is over (the
 * `eventEnded` moment, on its Share tab) it first asks how the event went,
 * with a link to the project's feedback discussion (`FEEDBACK_URL`): a plain
 * link, nothing is sent from the instance. In the flow of the page, at its
 * end: no popup, no overlay, nothing above it moves when it appears.
 *
 * What this browser answered is read after mount, so the server and the first
 * render show nothing. Once answered, focus goes to the footer, where the
 * links stay.
 */
export function SupportCard({ links, moment, className }: { links: SupportLink[]; moment: SupportMoment; className?: string }) {
  const t = useT();
  const titleId = useId();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const now = Date.now();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
    setShown(supportCardAllowed(readSupportMemory(now), now));
    // Answered in another tab: hidden here too (never shown again by it, though).
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== SUPPORT_STORAGE_KEY) return;
      const at = Date.now();
      if (!supportCardAllowed(readSupportMemory(at), at)) setShown(false);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  if (!shown || links.length === 0) return null;
  const feedback = moment === "eventEnded";

  function answer(dismiss: () => void) {
    dismiss();
    setShown(false);
    document.getElementById(ADMIN_FOOTER_ID)?.focus({ preventScroll: true });
  }

  return (
    <aside
      aria-labelledby={titleId}
      data-support-card={moment}
      className={cn("flex gap-4 rounded-xl bg-surface p-5 ring-1 ring-line", className)}
    >
      <span aria-hidden className="hidden size-10 shrink-0 place-items-center rounded-full bg-sunken text-ink-soft sm:grid">
        {feedback ? <MessageSquare className="size-5" /> : <Heart className="size-5" />}
      </span>
      <div className="min-w-0 flex-1 space-y-3">
        <div className="space-y-1">
          <h2 id={titleId} className="text-[17px] font-semibold text-ink">
            {t(feedback ? "admin.support.feedbackTitle" : "admin.support.cardTitle")}
          </h2>
          <p className="max-w-prose text-sm text-pretty text-ink-muted">{t(feedback ? "admin.support.feedbackBody" : "admin.support.cardBody")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
          {feedback && (
            <a href={FEEDBACK_URL} target="_blank" rel="noopener noreferrer" data-feedback className={buttonClass("primary", "md", "max-sm:h-11")}>
              {t("admin.support.feedback")}
              <span className="sr-only"> ({t("home.support.opens")})</span>
            </a>
          )}
          <SupportButtons links={links} labels={{ support: t("home.support.footer"), opens: t("home.support.opens") }} size="md" />
          {/* On a phone the platforms fill the line: these go under, their text lined up with the buttons'. */}
          <span className="flex flex-wrap items-center max-sm:-ml-3">
            <button
              type="button"
              onClick={() => answer(() => dismissSupportLater(Date.now()))}
              className="inline-flex h-10 items-center rounded-md px-3 text-sm text-ink-soft underline-offset-4 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink max-sm:h-11"
            >
              {t("admin.support.later")}
            </button>
            <button
              type="button"
              onClick={() => answer(dismissSupportForever)}
              className="inline-flex h-10 items-center rounded-md px-3 text-sm text-ink-muted underline-offset-4 hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink max-sm:h-11"
            >
              {t("admin.support.never")}
            </button>
          </span>
        </div>
      </div>
    </aside>
  );
}
