"use client";

import Link, { useLinkStatus } from "next/link";
import { cn } from "@/components/ui";

export interface EventTab {
  key: string;
  label: string;
  /** A count beside the label (pending photos). */
  badge?: number;
}

/** A dot while the clicked tab renders on the server: a big event can take a moment. */
function Pending() {
  const { pending } = useLinkStatus();
  return <span aria-hidden className={cn("ml-1.5 inline-block size-1.5 rounded-full bg-ink-muted align-middle opacity-0 transition-opacity", pending && "opacity-100 motion-safe:animate-pulse")} />;
}

/**
 * Tabs are links (`?tab=`): shareable, and they work before the page hydrates.
 * The page keeps its scroll position when switching.
 */
export function EventTabs({ tabs, current, label }: { tabs: EventTab[]; current: string; label: string }) {
  return (
    <nav aria-label={label} className="mb-6 flex gap-6 overflow-x-auto overflow-y-hidden border-b border-line">
      {tabs.map(({ key, label, badge }) => (
        <Link
          key={key}
          href={`?tab=${key}`}
          scroll={false}
          aria-current={current === key ? "page" : undefined}
          className={cn("-mb-px shrink-0 border-b-2 pb-3 text-sm transition", current === key ? "border-accent text-ink" : "border-transparent text-ink-muted hover:text-ink")}
        >
          {label}
          {badge !== undefined && badge > 0 && <span className="ml-2 rounded-full bg-accent px-1.5 text-xs text-accent-ink tabular-nums">{badge}</span>}
          <Pending />
        </Link>
      ))}
    </nav>
  );
}
