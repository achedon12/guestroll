"use client";

import dynamic from "next/dynamic";
import { useT } from "@/components/I18nProvider";
import { Skeleton } from "@/components/ui";
import type { SeriesPoint } from "@/lib/stats";

// Recharts weighs about 100 KB gzip: it loads with the chart, not with every
// admin page that imports this panel. Its box keeps its height meanwhile.
const UploadsBars = dynamic(() => import("./UploadsBars"), { ssr: false, loading: () => <Skeleton className="size-full" /> });

/**
 * Uploads only. Views run an order of magnitude higher than uploads, so plotting
 * both on one axis would flatten the uploads into the baseline; views and
 * downloads are totals in the stat tiles instead.
 */
export function UploadsChart({ series }: { series: SeriesPoint[] }) {
  const t = useT();
  const data = series.map((p) => ({ bucket: p.bucket.length > 10 ? p.bucket.slice(11) : p.bucket.slice(5), uploads: p.uploads }));

  if (data.every((d) => d.uploads === 0)) {
    return <p className="py-16 text-center text-sm text-ink-muted">{t("admin.stats.noUploads")}</p>;
  }

  return (
    <figure>
      <div className="h-56" role="img" aria-label={t("admin.uploadsSeries")}>
        <UploadsBars data={data} />
      </div>
      <details className="mt-3 text-xs text-ink-muted">
        <summary className="cursor-pointer select-none">{t("admin.stats.table")}</summary>
        <table className="mt-2 w-full text-left tabular-nums">
          <thead className="sr-only">
            <tr>
              <th scope="col">{t("admin.stats.when")}</th>
              <th scope="col">{t("admin.uploadsSeries")}</th>
            </tr>
          </thead>
          <tbody>
            {/* The table keeps the day with the hour: a series can span midnight. */}
            {series.map((p) => (
              <tr key={p.bucket} className="border-t border-line">
                <td className="py-1">{p.bucket.slice(5)}</td>
                <td className="py-1 text-right text-ink tabular-nums">{p.uploads}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
