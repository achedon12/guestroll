"use client";

import type { HTMLAttributes } from "react";
import { cn } from "./cn";

/**
 * A row of choice chips that scrolls sideways on a phone. It bleeds to the
 * screen edges (the page has px-5) so the chips scroll under them, while the
 * first and last chips line up with the page text. Vertical padding leaves room
 * for the chips' ring and focus outline, which a scroller would otherwise clip;
 * the edges fade so a chip half off screen reads as "more this way", never as a
 * label cut mid-letter. A chip that gets keyboard focus scrolls fully into
 * view: Chrome leaves a half-visible one where it is.
 */
export function ChipRow({ className, onFocus, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      role="radiogroup"
      onFocus={(e) => {
        onFocus?.(e);
        // Keyboard only: scrolling under a finger mid-tap would land the click on the next chip.
        if (e.target === e.currentTarget || !e.target.matches(":focus-visible")) return;
        const chip = e.target.getBoundingClientRect();
        const row = e.currentTarget.getBoundingClientRect();
        const pad = parseFloat(getComputedStyle(e.currentTarget).scrollPaddingLeft) || 0;
        // "start" lands on a snap point; "nearest" would be pulled back by the snap.
        if (chip.left < row.left + pad || chip.right > row.right - pad) e.target.scrollIntoView({ block: "nearest", inline: "start" });
      }}
      className={cn(
        "-mx-5 flex snap-x snap-proximity scroll-px-5 gap-2 overflow-x-auto overscroll-x-contain px-5 py-1",
        "[mask-image:linear-gradient(to_right,transparent,#000_1rem,#000_calc(100%-1rem),transparent)]",
        className,
      )}
      {...props}
    />
  );
}

/** A chip in a ChipRow: 44 px tall for thumbs, at most 16rem wide. Put the label in a `truncate` span. */
export const chipClass = (active: boolean, className?: string) =>
  cn(
    "flex min-h-11 max-w-64 shrink-0 snap-start items-center gap-1.5 rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink",
    active ? "bg-ink text-canvas" : "bg-surface text-ink ring-1 ring-line-2 hover:bg-sunken",
    className,
  );
