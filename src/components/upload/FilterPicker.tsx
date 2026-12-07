"use client";

import { useT } from "@/components/I18nProvider";
import { Chip, ChipLabel, ChipRow } from "@/components/ui";
import { FILTERS, type Filter } from "@/lib/effects";

// A gradient per filter, so the chip hints at the look without decoding a photo.
const SWATCH: Record<Filter, string> = {
  none: "linear-gradient(135deg,#7aa7d9,#f2c66d)",
  bw: "linear-gradient(135deg,#222,#ddd)",
  warm: "linear-gradient(135deg,#d9894a,#f6d38b)",
  vintage: "linear-gradient(135deg,#8a6a4a,#e5cfa5)",
  vivid: "linear-gradient(135deg,#0a84ff,#ff375f)",
};

/** Applied to the next photos when they're sent, never to ones already queued. */
export function FilterPicker({ value, onChange }: { value: Filter; onChange: (filter: Filter) => void }) {
  const t = useT();
  return (
    <ChipRow aria-label={t("guest.filters")}>
      {FILTERS.map((f) => (
        <Chip key={f} active={value === f} onClick={() => onChange(f)} className="gap-2 pl-2.5">
          <span className="size-6 shrink-0 rounded-full ring-1 ring-black/10" style={{ background: SWATCH[f] }} aria-hidden />
          <ChipLabel>{t(`guest.filterNames.${f}`)}</ChipLabel>
        </Chip>
      ))}
    </ChipRow>
  );
}
