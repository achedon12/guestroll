"use client";

import { useT } from "@/components/I18nProvider";

export interface CoverageRow {
  key: string;
  label: string;
  photos: number;
  guests: number;
}

/**
 * Photos and guests per moment or per table, in the hosts' order. The empty
 * ones stay in the list, marked: the gaps are what the hosts look for.
 */
export function CoverageStats({ rows }: { rows: CoverageRow[] }) {
  const t = useT();
  const max = Math.max(1, ...rows.map((r) => r.photos));
  return (
    <ol className="space-y-3">
      {rows.map((r) => (
        <li key={r.key} className="space-y-1">
          <div className="flex justify-between gap-3 text-sm">
            <span className="truncate text-ink">{r.label}</span>
            {r.photos === 0 ? (
              <span className="shrink-0 text-ink-soft">{t("admin.stats.noPhotosYet")}</span>
            ) : (
              <span className="shrink-0 tabular-nums text-ink-soft">
                <span className="font-medium">{r.photos}</span>
                {" · "}
                {t(r.guests === 1 ? "admin.stats.guestsOne" : "admin.stats.guestsOther", { n: r.guests })}
              </span>
            )}
          </div>
          <div className="h-2 rounded-full bg-sunken">
            <div className="h-full rounded-full bg-ink" style={{ width: `${(r.photos / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ol>
  );
}

/**
 * The rows for a list of moments or places: every one of them, in order, then
 * the photos outside them (`extraId`) when there are some.
 */
export function coverageRows<Id extends string | null>(
  items: readonly { id: string; label: string }[],
  counts: readonly { id: Id; photos: number; guests: number }[],
  extra: { id: Id; label: string },
): CoverageRow[] {
  const byId = new Map<Id | string, { photos: number; guests: number }>(counts.map((c) => [c.id, c]));
  const rows = items.map((i) => ({ key: i.id, label: i.label, photos: byId.get(i.id)?.photos ?? 0, guests: byId.get(i.id)?.guests ?? 0 }));
  const outside = byId.get(extra.id);
  if (outside && outside.photos > 0) rows.push({ key: `extra:${extra.id ?? ""}`, label: extra.label, ...outside });
  return rows;
}
