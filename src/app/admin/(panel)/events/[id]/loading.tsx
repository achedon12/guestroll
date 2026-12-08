import { Skeleton } from "@/components/ui";

/** An event page on its way: header, tabs, then a contact sheet's worth of squares. */
export default function Loading() {
  return (
    <div aria-busy>
      <div className="mb-8 flex items-start gap-4 sm:mb-10">
        <Skeleton className="mt-1 hidden size-14 shrink-0 rounded-2xl sm:block" />
        <div className="w-full space-y-3">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-11 w-80 max-w-full" />
        </div>
      </div>
      <div className="mb-6 flex h-12 items-center gap-7 border-b border-line sm:mb-8">
        {["w-16", "w-20", "w-14", "w-24", "w-18"].map((w) => (
          <Skeleton key={w} className={`h-5 ${w}`} />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1 sm:grid-cols-5 lg:grid-cols-8 2xl:grid-cols-10 min-[120rem]:grid-cols-12">
        {Array.from({ length: 16 }, (_, i) => (
          <Skeleton key={i} className="aspect-square rounded-none" />
        ))}
      </div>
    </div>
  );
}
