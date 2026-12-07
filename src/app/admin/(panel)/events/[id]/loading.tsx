import { Skeleton } from "@/components/ui";

/** An event page on its way: header, tabs, then a contact sheet's worth of squares. */
export default function Loading() {
  return (
    <div aria-busy>
      <Skeleton className="mb-8 h-9 w-72 max-w-full" />
      <div className="mb-6 flex gap-6 border-b border-line pb-3">
        {["w-16", "w-20", "w-14", "w-24", "w-18"].map((w) => (
          <Skeleton key={w} className={`h-5 ${w}`} />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1 sm:grid-cols-5 lg:grid-cols-8">
        {Array.from({ length: 16 }, (_, i) => (
          <Skeleton key={i} className="aspect-square rounded-none" />
        ))}
      </div>
    </div>
  );
}
