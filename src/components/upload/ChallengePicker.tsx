"use client";

import { Check } from "lucide-react";
import { useT } from "@/components/I18nProvider";
import { ChipRow, chipClass } from "@/components/ui";
import type { Challenge } from "@/lib/challenges";

interface ChallengePickerProps {
  challenges: Challenge[];
  value: string | null;
  onChange: (id: string | null) => void;
  /** Challenges this guest already answered: ticked, still pickable. */
  done: ReadonlySet<string>;
}

/** A row of prompts above the shutter. Picking one tags the next photos; "Free photo" goes back to untagged. */
export function ChallengePicker({ challenges, value, onChange, done }: ChallengePickerProps) {
  const t = useT();
  return (
    <section className="space-y-2.5" aria-labelledby="challenges-title">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="challenges-title" className="text-lg font-bold tracking-tight">
          {t("guest.challenges")}
        </h2>
        <span className="text-sm tabular-nums text-ink-muted">{t("guest.challengesDone", { done: done.size, total: challenges.length })}</span>
      </div>
      {/* A long label is cut with an ellipsis here; the camera shows it in full once picked. */}
      <ChipRow aria-labelledby="challenges-title">
        <button type="button" role="radio" aria-checked={value === null} onClick={() => onChange(null)} className={chipClass(value === null)}>
          <span className="truncate">{t("guest.freePhoto")}</span>
        </button>
        {challenges.map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={value === c.id} onClick={() => onChange(c.id)} title={c.label} className={chipClass(value === c.id)}>
            {done.has(c.id) && <Check className="size-3.5 shrink-0" aria-label={t("guest.challengeDone")} />}
            <span className="truncate">{c.label}</span>
          </button>
        ))}
      </ChipRow>
    </section>
  );
}
