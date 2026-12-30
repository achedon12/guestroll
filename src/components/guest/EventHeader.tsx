import { LookBanner, LookCard, LookText } from "@/components/guestPage/Look";
import { cn } from "@/components/ui/cn";
import type { PublicEvent } from "@/lib/events";
import type { PageLook } from "@/lib/guestPage/look";

/** The date as a film print would stamp it in the corner: 17 10 '26. */
function stamp(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day} ${month} '${year.slice(2)}`;
}

interface EventHeaderProps {
  event: Pick<PublicEvent, "slug" | "name" | "description" | "eventDate" | "logoVersion">;
  locale: string;
  /** The hosts' custom page, when it's on: their title, words, picture and invitation. */
  look?: PageLook | null;
  /** The invitation card's description when the hosts wrote none. */
  cardAlt?: string;
  /** How wide the page's column is, for the pictures' `sizes`. */
  sizes?: string;
}

export function EventHeader({ event, locale, look, cardAlt = "", sizes = "(min-width: 36rem) 36rem, 100vw" }: EventHeaderProps) {
  const title = look?.texts.title ?? event.name;
  // The hosts' welcome, in the guest's language when they wrote one, stands in for the event's description.
  const welcome = look?.texts.welcome;
  const description = welcome ?? event.description;
  const center = look?.align === "center";
  return (
    <header className={cn("space-y-3", center && "text-center")}>
      {look?.card && (
        <div className="mb-6">
          <LookCard image={look.card} alt={look.texts.cardAlt ?? cardAlt} sizes={sizes} />
        </div>
      )}
      {look?.image?.mode === "header" && (
        <div className="mb-6">
          <LookBanner image={look.image} sizes={sizes} />
        </div>
      )}
      {event.logoVersion && (
        // eslint-disable-next-line @next/next/no-img-element -- tiny branding image from our own route
        <img src={`/api/e/${event.slug}/logo?v=${event.logoVersion}`} alt="" className={cn("mb-4 size-16 object-contain", center && "mx-auto")} />
      )}
      <h1 className="text-[clamp(2.5rem,11vw,4.5rem)] leading-[0.92] font-extrabold tracking-[-0.03em] [font-stretch:80%]">{title}</h1>
      {look?.texts.subtitle && <p className="text-lg font-medium text-pretty text-ink-soft">{look.texts.subtitle}</p>}
      {(event.eventDate || description) && (
        <div className={cn("flex items-baseline gap-3", center && "flex-col items-center gap-1")}>
          {event.eventDate && (
            <time dateTime={event.eventDate} lang={locale} className="shrink-0 font-semibold tabular-nums text-stamp-text">
              {stamp(event.eventDate)}
            </time>
          )}
          {welcome ? <LookText text={welcome} className="text-[15px] text-ink-soft" /> : description && <p className="text-[15px] text-pretty text-ink-soft">{description}</p>}
        </div>
      )}
    </header>
  );
}
