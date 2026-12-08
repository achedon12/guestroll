"use client";

import Link, { useLinkStatus } from "next/link";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/components/ui";

export interface EventTab {
  key: string;
  label: string;
  /** A count beside the label (pending photos). */
  badge?: number;
  /** What the count means, for screen readers ("405 pending"): a bare number says nothing. */
  badgeLabel?: string;
}

/** A dot while the clicked tab renders on the server: a big event can take a moment. */
function Pending() {
  const { pending } = useLinkStatus();
  return <span aria-hidden className={cn("ml-1.5 inline-block size-1.5 rounded-full bg-ink-muted align-middle opacity-0 transition-opacity", pending && "opacity-100 motion-safe:animate-pulse")} />;
}

const FADE = "1.5rem";

/**
 * Tabs are links (`?tab=`): shareable, and they work before the page hydrates.
 * The page keeps its scroll position when switching. On a phone the row
 * scrolls sideways: the active tab is brought into view, and an edge with more
 * tabs behind it fades, so a cut-off label reads as "more this way".
 */
export function EventTabs({ tabs, current, label }: { tabs: EventTab[]; current: string; label: string }) {
  const nav = useRef<HTMLElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  useEffect(() => {
    const row = nav.current;
    if (!row) return;
    const active = row.querySelector<HTMLElement>('[aria-current="page"]');
    // Scrolls the row only, never the page.
    if (active && (active.offsetLeft < row.scrollLeft || active.offsetLeft + active.offsetWidth > row.scrollLeft + row.clientWidth)) {
      row.scrollLeft = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2;
    }
    const update = () => setEdges({ start: row.scrollLeft > 1, end: row.scrollLeft + row.clientWidth < row.scrollWidth - 1 });
    update();
    row.addEventListener("scroll", update, { passive: true });
    const resize = new ResizeObserver(update);
    resize.observe(row);
    return () => {
      row.removeEventListener("scroll", update);
      resize.disconnect();
    };
  }, [current]);

  // A mask, not a color: it fades whatever the theme.
  const mask = `linear-gradient(to right, ${edges.start ? `transparent, black ${FADE}` : "black, black"}, ${edges.end ? `black calc(100% - ${FADE}), transparent` : "black"})`;

  return (
    <nav
      ref={nav}
      aria-label={label}
      data-fade-start={edges.start || undefined}
      data-fade-end={edges.end || undefined}
      className="relative mb-6 flex gap-5 overflow-x-auto overflow-y-hidden border-b border-line sm:mb-8 sm:gap-7"
      style={edges.start || edges.end ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
    >
      {tabs.map(({ key, label, badge, badgeLabel }) => (
        <Link
          key={key}
          href={`?tab=${key}`}
          scroll={false}
          aria-current={current === key ? "page" : undefined}
          className={cn(
            "-mb-px flex h-12 shrink-0 items-center rounded-t-sm border-b-[3px] pt-0.5 text-[15px] transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink",
            current === key ? "border-accent font-semibold text-ink" : "border-transparent text-ink-muted hover:border-line-2 hover:text-ink",
          )}
        >
          {label}
          {badge !== undefined && badge > 0 && (
            <>
              <span aria-hidden className="ml-2 rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-accent-ink tabular-nums ring-1 ring-line ring-inset">
                {badge}
              </span>
              {badgeLabel && <span className="sr-only">, {badgeLabel}</span>}
            </>
          )}
          <Pending />
        </Link>
      ))}
    </nav>
  );
}
