import { cn } from "@/components/ui";
import { MB } from "@/lib/constants";
import { formatBytes } from "@/lib/format";
import type { Translate } from "@/lib/i18n/translate";

/** What an event stores: the plain size, or "1.2 GB of 5 GB" and a bar once it has a limit. */
export function StorageUse({ bytes, maxStorageMb, t, locale, className }: { bytes: number; maxStorageMb: number; t: Translate; locale: string; className?: string }) {
  if (maxStorageMb <= 0) return <span className={className}>{formatBytes(bytes, locale)}</span>;
  const limit = maxStorageMb * MB;
  // The hosts' own imports aren't stopped by the limit: an event can store more than it.
  // A size stays in one piece when the line breaks.
  const size = (n: number) => formatBytes(n, locale).replace(" ", "\u00a0");
  const percent = Math.min(100, (bytes / limit) * 100);
  return (
    <span className={cn("inline-block", className)}>
      {t("admin.eventList.storageOf", { used: size(bytes), limit: size(limit) })}
      <span aria-hidden className="mt-1 block h-1.5 rounded-full bg-sunken ring-1 ring-line ring-inset">
        <span className="block h-full rounded-full bg-ink" style={{ width: `${percent}%` }} />
      </span>
    </span>
  );
}
