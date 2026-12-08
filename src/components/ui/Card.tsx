import type { HTMLAttributes } from "react";
import { cn } from "./cn";

/** A separable object (an export, a link, a figure): white on the paper, a hairline, the home page's radius. */
export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-xl bg-surface p-5 ring-1 ring-line sm:p-6", className)} {...props} />;
}

/** `as="h3"` for a card under a section heading of its own (the Share tab). */
export function CardTitle({ className, as: Tag = "h2", ...props }: HTMLAttributes<HTMLHeadingElement> & { as?: "h2" | "h3" }) {
  return <Tag className={cn("text-lg leading-snug font-bold tracking-tight text-ink", className)} {...props} />;
}
