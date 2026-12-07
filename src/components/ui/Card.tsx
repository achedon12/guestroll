import type { HTMLAttributes } from "react";
import { cn } from "./cn";

export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("rounded-xl bg-surface p-5 ring-1 ring-line", className)} {...props} />;
}

/** `as="h3"` for a card under a section heading of its own (the Share tab). */
export function CardTitle({ className, as: Tag = "h2", ...props }: HTMLAttributes<HTMLHeadingElement> & { as?: "h2" | "h3" }) {
  return <Tag className={cn("text-[17px] font-semibold text-ink", className)} {...props} />;
}
