import { Heart } from "lucide-react";
import { buttonClass, cn } from "@/components/ui";
import { SUPPORT_PLATFORM_NAMES, type SupportLink } from "@/lib/support";

/**
 * Links to support the Guestroll project. Plain links in the flow of the
 * page: no popup, no overlay, no script from the platforms, nothing counted.
 *
 * The caller passes the links (`supportLinks(config.support)`, read on the
 * server) and the words, so these work in server and client components
 * alike. Never on a page guests see: their hosts' party is not the place.
 */
interface Labels {
  /** "Support the project": what a screen reader hears before the platform's name. */
  support: string;
  /** "opens in a new tab". */
  opens: string;
}

/**
 * One button per platform, the platform's name on it. `md` for a card in the
 * admin: 44 px tall on a phone, the size of the admin's buttons above that.
 */
export function SupportButtons({ links, labels, className, size = "lg" }: { links: SupportLink[]; labels: Labels; className?: string; size?: "md" | "lg" }) {
  if (links.length === 0) return null;
  return (
    <ul className={cn("flex flex-wrap", size === "lg" ? "gap-3" : "gap-2", className)}>
      {links.map((link) => (
        <li key={link.platform}>
          <a
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            data-support={link.platform}
            className={
              size === "lg"
                ? buttonClass("secondary", "lg", "motion-safe:transition-[transform,background-color] motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0")
                : buttonClass("secondary", "md", "max-sm:h-11")
            }
          >
            <span className="sr-only">{labels.support}: </span>
            {SUPPORT_PLATFORM_NAMES[link.platform]}
            <span className="sr-only"> ({labels.opens})</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** A single discreet link to the first configured platform, for a footer or a menu. */
export function SupportLinkInline({ links, labels, className }: { links: SupportLink[]; labels: Labels; className?: string }) {
  const [link] = links;
  if (!link) return null;
  return (
    <a
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      data-support={link.platform}
      className={cn("inline-flex items-center gap-1.5 underline-offset-4 hover:text-ink hover:underline", className)}
    >
      <Heart aria-hidden className="size-4" />
      {labels.support}
      <span className="sr-only">
        {" "}
        ({SUPPORT_PLATFORM_NAMES[link.platform]}, {labels.opens})
      </span>
    </a>
  );
}

/**
 * Every configured platform as a plain text link, for a footer that offers
 * them all without buttons: "♥ Support the project: Ko-fi · PayPal · GitHub
 * Sponsors". 44 px tall on a phone, a line of text above that.
 */
export function SupportTextLinks({ links, labels, className }: { links: SupportLink[]; labels: Labels; className?: string }) {
  if (links.length === 0) return null;
  return (
    <p className={cn("flex flex-wrap items-center gap-x-1.5", className)}>
      <span className="inline-flex items-center gap-1.5">
        <Heart aria-hidden className="size-4 shrink-0" />
        {labels.support}
      </span>
      {/* Each separator rides with the link before it: a wrapped line starts with a link, never with "·". */}
      {links.map((link, i) => (
        <span key={link.platform} className="inline-flex items-center gap-x-1.5 whitespace-nowrap">
          <a
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            data-support={link.platform}
            className="inline-flex items-center rounded-sm underline decoration-line-2 underline-offset-4 hover:text-ink hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink max-sm:min-h-11"
          >
            <span className="sr-only">{labels.support}: </span>
            {SUPPORT_PLATFORM_NAMES[link.platform]}
            <span className="sr-only"> ({labels.opens})</span>
          </a>
          {i < links.length - 1 && (
            <span aria-hidden data-separator>
              ·
            </span>
          )}
        </span>
      ))}
    </p>
  );
}
