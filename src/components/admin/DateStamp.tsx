import { cn } from "@/components/ui";

/** An event's date as a print's stamp: orange on the camera's dark body, as on the home page. */
export function DateStamp({ date, className }: { date: string; className?: string }) {
  return (
    <time dateTime={date} className={cn("inline-flex rounded-md bg-device px-1.5 py-0.5 text-xs font-bold tracking-wide text-stamp tabular-nums", className)}>
      {date}
    </time>
  );
}
