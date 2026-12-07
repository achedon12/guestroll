import { cn } from "./cn";

/** Reserves the size of content still loading. No shimmer: motion only answers an action. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("rounded-md bg-sunken", className)} />;
}
