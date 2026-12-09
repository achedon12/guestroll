import type { CSSProperties, ReactNode } from "react";
import { accentStyle } from "@/components/EventTheme";
import { cn } from "@/components/ui/cn";
import type { LookImage, PageLook } from "@/lib/guestPage/look";
import { splitLinks } from "@/lib/guestPage/style";

/*
 * The hosts' custom guest page, drawn without a line of script: these render on
 * the server (the admin's preview draws them in the browser too), so a guest's
 * phone downloads no more JavaScript for a styled page than for a plain one.
 */

function Picture({ image, sizes, alt, className, style, priority }: { image: LookImage; sizes: string; alt: string; className?: string; style?: CSSProperties; priority?: boolean }) {
  return (
    <picture>
      {image.sources.map((source) => (
        <source key={source.type} type={source.type} srcSet={source.srcSet} sizes={sizes} />
      ))}
      <img src={image.src} alt={alt} width={image.width} height={image.height} decoding="async" fetchPriority={priority ? "high" : undefined} className={className} style={style} />
    </picture>
  );
}

/**
 * The event's color, and the hosts' style when their page is on. Without it,
 * exactly the wrapper the pages always had: an event that never turns its
 * page on looks the same as before.
 */
export function LookFrame({ look, color, className, children }: { look: PageLook | null; color: string; className?: string; children: ReactNode }) {
  if (!look) {
    return (
      <div style={accentStyle(color)} className={className}>
        {children}
      </div>
    );
  }
  const background = look.image?.mode === "background" ? look.image : null;
  return (
    // isolate: the background goes under the page's content, not under the body's paper.
    <div style={{ ...accentStyle(color), ...look.vars } as CSSProperties} className={cn(className, look.className, background && "relative isolate")}>
      {look.fontCss && <style>{look.fontCss}</style>}
      {look.preloadFont && <link rel="preload" href={look.preloadFont} as="font" type="font/woff2" crossOrigin="anonymous" />}
      {background && (
        <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
          <Picture image={background} sizes="100vw" alt="" priority className="size-full object-cover" style={{ objectPosition: background.position }} />
          <div className="gp-veil absolute inset-0" />
        </div>
      )}
      {children}
    </div>
  );
}

/** The picture above the title (`header` mode): cropped to a banner around the hosts' focus point. */
export function LookBanner({ image, sizes }: { image: NonNullable<PageLook["image"]>; sizes: string }) {
  return (
    <div className="aspect-[16/9] w-full overflow-hidden rounded-2xl bg-sunken">
      <Picture image={image} sizes={sizes} alt="" priority className="size-full object-cover" style={{ objectPosition: image.position }} />
    </div>
  );
}

/** The invitation card: whole, never cropped, as a print. Its text is the hosts' to describe (`cardAlt`). */
export function LookCard({ image, alt, sizes }: { image: LookImage; alt: string; sizes: string }) {
  return (
    <figure className="print mx-auto w-fit max-w-full -rotate-1">
      <Picture image={image} sizes={sizes} alt={alt} className="h-auto max-h-[55dvh] w-auto max-w-full object-contain" />
    </figure>
  );
}

/** The hosts' words: plain text, their line breaks kept, web addresses as links leaving the page. */
export function LookText({ text, className }: { text: string; className?: string }) {
  return (
    <p className={cn("whitespace-pre-line text-pretty", className)}>
      {splitLinks(text).map((part, i) =>
        "href" in part ? (
          <a key={i} href={part.href} target="_blank" rel="noopener noreferrer nofollow ugc" className="font-medium break-all underline underline-offset-2">
            {part.text}
          </a>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </p>
  );
}
