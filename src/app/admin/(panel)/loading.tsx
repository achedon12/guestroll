import { Skeleton } from "@/components/ui";

/** Shown while an admin page renders on the server: the nav stays, the page's shape appears at once. */
export default function Loading() {
  return (
    <div aria-busy className="space-y-6">
      <Skeleton className="h-9 w-64 max-w-full" />
      <Skeleton className="h-28" />
      <Skeleton className="h-48" />
      <Skeleton className="h-48" />
    </div>
  );
}
