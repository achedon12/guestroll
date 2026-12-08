import type { ReactNode } from "react";
import { cn } from "./cn";

const TONES = {
  neutral: "bg-sunken text-ink-soft ring-line",
  // An inset edge: a pale or very dark event color still has an outline on its page.
  accent: "bg-accent text-accent-ink ring-line ring-inset",
  ok: "bg-ok/10 text-ok ring-ok/25",
  danger: "bg-danger/10 text-danger ring-danger/25",
};

/** A short state ("Open", "6 to approve"). Its words carry the meaning; the tone only repeats it. */
export function Badge({ tone = "neutral", children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ring-1", TONES[tone])}>
      {children}
    </span>
  );
}
