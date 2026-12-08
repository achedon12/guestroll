import type { ReactNode } from "react";
import { cn } from "@/components/ui";

/**
 * The top of every admin page, set like the home page's headings: heavy and
 * narrow. `context` is a line above the title, only when it adds something
 * (the date of an event, its state); `lead` a sentence under it; `identity` a
 * mark before the title (the event's color). Actions sit on the right on wide
 * screens, under the title on a phone.
 */
export function PageHeader({
  context,
  title,
  lead,
  identity,
  actions,
  className,
}: {
  context?: ReactNode;
  title: string;
  lead?: ReactNode;
  identity?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-8 flex flex-wrap items-end justify-between gap-x-6 gap-y-5 sm:mb-10 [&>*]:min-w-0", className)}>
      <div className="flex min-w-0 items-start gap-4">
        {identity}
        <div className="min-w-0 space-y-2">
          {context && <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-ink-muted">{context}</div>}
          {/* Small enough on a 320 px phone for a long German word to fit; hyphenated (the page's lang) before it is cut. */}
          <h1 className="font-display text-[clamp(1.625rem,8vw,2.75rem)] leading-[1.02] hyphens-auto [overflow-wrap:anywhere]">{title}</h1>
          {lead && <p className="max-w-2xl text-pretty text-ink-soft">{lead}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}
