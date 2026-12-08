import { Skeleton } from "@/components/ui";

/** Shown while an admin page renders on the server: the nav stays, the page's shape appears at once. */
export default function Loading() {
  return (
    <div aria-busy className="space-y-8">
      <Skeleton className="h-11 w-64 max-w-full" />
      <Skeleton className="h-28 rounded-xl" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="hidden h-64 rounded-xl sm:block" />
        <Skeleton className="hidden h-64 rounded-xl lg:block" />
      </div>
    </div>
  );
}
