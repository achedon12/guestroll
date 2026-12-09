"use client";

import { useT } from "@/components/I18nProvider";
import { Chip, ChipLabel, ChipRow } from "@/components/ui";

/**
 * "All moments", then the programme's moments: one filter for the shared
 * album, gallery links and the souvenir album. Shows nothing without a
 * programme. `""` is "all".
 */
export function MomentChips({ moments, value, onChange }: { moments: { id: string; label: string }[]; value: string; onChange: (id: string) => void }) {
  const t = useT();
  if (moments.length === 0) return null;
  return (
    <ChipRow aria-label={t("shared.byMoment")}>
      {[{ id: "", label: t("shared.allMoments") }, ...moments].map((m) => (
        <Chip key={m.id || "all"} active={value === m.id} onClick={() => onChange(m.id)}>
          <ChipLabel>{m.label}</ChipLabel>
        </Chip>
      ))}
    </ChipRow>
  );
}
