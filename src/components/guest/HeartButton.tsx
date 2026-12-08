"use client";

import { Heart } from "lucide-react";
import { useState } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { cn } from "@/components/ui";
import { formatNumber } from "@/lib/format";
import { pluralSuffix } from "@/lib/i18n/plural";

interface HeartButtonProps {
  reacted: boolean;
  count: number;
  onToggle: () => void;
  /** `tile`: a small pill in a print's corner. `viewer`: the full-size viewer's button. */
  variant: "tile" | "viewer";
  className?: string;
}

/**
 * The guest's heart on a photo: a toggle (`aria-pressed`) named with the count,
 * "Love this photo, 3 hearts". Drawn on the photo itself, white on a dark pill,
 * so it reads on any picture in both themes. The touch target is 44 px whatever
 * the pill's size; the pop when it fills is skipped with reduced motion.
 */
export function HeartButton({ reacted, count, onToggle, variant, className }: HeartButtonProps) {
  const t = useT();
  const locale = useLocale();
  const tile = variant === "tile";
  // Pops when the guest fills it, not for the hearts already there when the page loads.
  const [popped, setPopped] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        setPopped(!reacted);
        onToggle();
      }}
      aria-pressed={reacted}
      aria-label={t(`guest.reactions.toggle${pluralSuffix(locale, count)}`, { n: formatNumber(count, locale) })}
      className={cn(
        "group flex focus-visible:outline-none",
        // The tile's pill sits in the photo's corner; the button around it stays 44 px on touch, growing with the count.
        tile ? "min-h-10 min-w-10 items-end justify-end p-1 pointer-coarse:min-h-11 pointer-coarse:min-w-11" : "min-h-11 min-w-11 items-center justify-center",
        className,
      )}
    >
      <span
        className={cn(
          "flex items-center gap-1 rounded-full font-semibold text-white tabular-nums group-focus-visible:outline-2 group-focus-visible:outline-white group-focus-visible:shadow-[0_0_0_4px_#1a1b1d]",
          tile ? "h-7 bg-black/60 px-2 text-xs group-hover:bg-black/75" : "h-11 bg-white/10 px-4 text-base group-hover:bg-white/20",
        )}
      >
        <Heart className={cn(tile ? "size-4" : "size-5", reacted && "fill-current text-heart", reacted && popped && "heart-pop")} aria-hidden />
        {count > 0 && <span>{formatNumber(count, locale)}</span>}
      </span>
    </button>
  );
}

/**
 * How many hearts a photo has, for a visitor who can't give one (a gallery
 * link): the same pill as the button, read, not pressed. Hidden at zero.
 */
export function HeartCount({ count, variant = "tile", className }: { count: number; variant?: "tile" | "viewer"; className?: string }) {
  const t = useT();
  const locale = useLocale();
  const label = t(`guest.reactions.count${pluralSuffix(locale, count)}`, { n: formatNumber(count, locale) });
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "pointer-events-none flex items-center gap-1 rounded-full font-semibold text-white tabular-nums",
        variant === "tile" ? "h-7 bg-black/60 px-2 text-xs" : "h-11 bg-white/10 px-4 text-base",
        className,
      )}
    >
      <Heart className={cn(variant === "tile" ? "size-4" : "size-5", "fill-current text-heart")} aria-hidden />
      <span aria-hidden>{formatNumber(count, locale)}</span>
    </span>
  );
}
