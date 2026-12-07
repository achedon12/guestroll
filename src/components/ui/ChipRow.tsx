"use client";

import type { ButtonHTMLAttributes, HTMLAttributes, KeyboardEvent, ReactNode } from "react";
import { cn } from "./cn";

const EDGE_FADE = "linear-gradient(to right, transparent, #000 1rem, #000 calc(100% - 1rem), transparent)";

/** The chip to scroll into view, keyboard only: scrolling under a finger mid-tap would land the click on the next chip. */
function revealFocused(row: HTMLElement, chip: HTMLElement) {
  if (!chip.matches(":focus-visible")) return;
  const r = row.getBoundingClientRect();
  const c = chip.getBoundingClientRect();
  const pad = parseFloat(getComputedStyle(row).scrollPaddingLeft) || 0;
  // Chrome leaves a half-visible chip where it is; "nearest" brings its far edge just inside the row.
  if (c.left < r.left + pad || c.right > r.right - pad) chip.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** Radio-group keys: arrows move and select, Home and End jump to the ends. Tab enters and leaves the row in one stop. */
function onArrowKeys(e: KeyboardEvent<HTMLDivElement>) {
  // Alt+Left is the browser's Back, Ctrl/Cmd+arrows belong to the system: not ours.
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const chips = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not(:disabled)')];
  const at = chips.indexOf(e.target as HTMLElement);
  if (at < 0) return;
  const next = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: chips.length - 1 }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  const chip = chips[(next + chips.length) % chips.length];
  chip.focus();
  chip.click();
}

/**
 * A row of choice chips that scrolls sideways on a phone. It bleeds to the
 * screen edges (the page has px-5) so the chips scroll under them, while the
 * first and last chips line up with the page text. Vertical padding leaves room
 * for the chips' ring and focus outline, which a scroller would otherwise clip;
 * the edges fade so a chip half off screen reads as "more this way", never as a
 * label cut mid-letter.
 */
export function ChipRow({ className, onFocus, onKeyDown, style, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      role="radiogroup"
      onFocus={(e) => {
        onFocus?.(e);
        if (e.target !== e.currentTarget) revealFocused(e.currentTarget, e.target);
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (!e.defaultPrevented) onArrowKeys(e);
      }}
      className={cn("-mx-5 flex scroll-px-5 items-center gap-2 overflow-x-auto overscroll-x-contain px-5 py-1", className)}
      // Both spellings: Samsung Internet and older Chromium only know the prefixed one.
      style={{ maskImage: EDGE_FADE, WebkitMaskImage: EDGE_FADE, ...style }}
      {...props}
    />
  );
}

interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active: boolean;
}

/**
 * A radio chip in a ChipRow: 44 px tall for thumbs, at most 18rem wide (never
 * wider than the screen). A long label wraps to two lines, so a challenge's 60
 * characters read in full; only longer text would end with "…".
 */
export function Chip({ active, className, children, ...props }: ChipProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      tabIndex={active ? 0 : -1}
      className={cn(
        "flex min-h-11 max-w-[min(18rem,calc(100vw-2.5rem))] shrink-0 items-center gap-1.5 rounded-full px-4 py-1.5 text-left text-sm leading-5 font-medium transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink",
        active ? "bg-ink text-canvas" : "bg-surface text-ink ring-1 ring-line-2 hover:bg-sunken",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

/** A chip's label: on one line when it fits, wrapped to two otherwise, even inside one long word. */
export function ChipLabel({ children }: { children: ReactNode }) {
  return <span className="line-clamp-2 min-w-0 wrap-anywhere">{children}</span>;
}
