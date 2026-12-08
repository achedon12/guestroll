"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "./cn";

interface SegmentedControlProps<T extends string> {
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
  label: (value: T) => string;
  /** Accessible name of the group. */
  name: string;
  /** `tabs` for view switchers (filters), `radio` for a setting. */
  role?: "radio" | "tabs";
  /**
   * A composite widget: one tab stop, arrow keys, Home and End, a visible focus,
   * the active option kept in view and the overflowing edge faded. Opt-in so the
   * guest page's controls stay exactly as they are.
   */
  composite?: boolean;
  /**
   * A setting with a few options: when they don't fit on one row, they wrap to
   * the next (never a row that scrolls "Circle" out of sight, never a word cut
   * in two). Each option is as wide as its label; a label wider than the whole
   * control, the last resort, breaks between words or hyphenates (<html lang>).
   */
  fit?: boolean;
  className?: string;
}

export function SegmentedControl<T extends string>({ value, options, onChange, label, name, role = "radio", composite = false, fit = false, className }: SegmentedControlProps<T>) {
  const tabs = role === "tabs";
  const list = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  useEffect(() => {
    const el = list.current;
    if (!composite || !el) return;
    const measure = () => setEdges({ start: el.scrollLeft > 1, end: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 });
    // Scroll the strip only, never the page: the active option comes into view sideways.
    const active = el.querySelector<HTMLElement>("[data-active]");
    if (active) {
      const left = active.offsetLeft;
      const right = left + active.offsetWidth;
      if (left < el.scrollLeft) el.scrollLeft = left - 16;
      else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth + 16;
    }
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      el.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, [composite, value]);

  const onKeyDown = (e: KeyboardEvent) => {
    const index = options.indexOf(value);
    const next = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: options.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const option = options[(next + options.length) % options.length];
    onChange(option);
    list.current?.querySelector<HTMLElement>(`[data-option="${CSS.escape(option)}"]`)?.focus();
  };

  return (
    <div
      ref={list}
      role={tabs ? "tablist" : "radiogroup"}
      aria-label={name}
      onKeyDown={composite ? onKeyDown : undefined}
      className={cn(
        // .seg: the admin draws it as a track of pills (globals.css); the guest pages keep this look.
        "seg max-w-full gap-0.5 rounded-lg bg-canvas p-0.5 ring-1 ring-line",
        fit ? "flex flex-wrap" : "flex overflow-x-auto",
        composite && "relative [scrollbar-width:none]",
        composite && !fit && edges.start && edges.end && "[mask-image:linear-gradient(to_right,transparent,black_2rem,black_calc(100%-2rem),transparent)]",
        composite && !fit && !edges.start && edges.end && "[mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]",
        composite && !fit && edges.start && !edges.end && "[mask-image:linear-gradient(to_right,transparent,black_2rem)]",
        className,
      )}
    >
      {options.map((option) => {
        const active = value === option;
        return (
          <button
            key={option}
            type="button"
            role={tabs ? "tab" : "radio"}
            {...(tabs ? { "aria-selected": active } : { "aria-checked": active })}
            {...(composite ? { tabIndex: active ? 0 : -1, "data-option": option, "data-active": active || undefined } : {})}
            onClick={() => onChange(option)}
            className={cn(
              "rounded-md py-1.5 text-sm transition-colors",
              fit ? "max-w-full flex-auto px-3 leading-tight hyphens-auto" : "flex-1 shrink-0 px-3 whitespace-nowrap",
              composite && "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink",
              active ? "bg-surface font-medium text-ink shadow-sm" : "text-ink-muted hover:text-ink",
            )}
          >
            {label(option)}
          </button>
        );
      })}
    </div>
  );
}
