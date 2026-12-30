"use client";

import { Check } from "lucide-react";
import { useT } from "@/components/I18nProvider";
import { Chip, ChipLabel, ChipRow } from "@/components/ui";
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
      <ChipRow aria-labelledby="challenges-title">
        <Chip active={value === null} onClick={() => onChange(null)}>
          <ChipLabel>{t("guest.freePhoto")}</ChipLabel>
        </Chip>
        {challenges.map((c) => (
          <Chip key={c.id} active={value === c.id} onClick={() => onChange(c.id)}>
            {done.has(c.id) && <Check className="size-3.5 shrink-0" role="img" aria-label={t("guest.challengeDone")} />}
            <ChipLabel>{c.label}</ChipLabel>
          </Chip>
        ))}
      </ChipRow>
    </section>
  );
}
