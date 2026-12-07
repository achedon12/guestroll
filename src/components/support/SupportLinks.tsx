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

/** One button per platform, the platform's name on it. */
export function SupportButtons({ links, labels, className }: { links: SupportLink[]; labels: Labels; className?: string }) {
  if (links.length === 0) return null;
  return (
    <ul className={cn("flex flex-wrap gap-3", className)}>
      {links.map((link) => (
        <li key={link.platform}>
          <a
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            data-support={link.platform}
            className={buttonClass("secondary", "lg", "motion-safe:transition-[transform,background-color] motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0")}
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
