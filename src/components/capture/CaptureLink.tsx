"use client";

import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** The quiet action under the shutter: film a video, pick from the library. */
export function CaptureLink({ icon: Icon, onClick, disabled, children }: { icon: LucideIcon; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-11 items-center gap-2 rounded-lg px-4 text-sm font-medium text-accent-ink underline decoration-accent-ink/40 underline-offset-4 hover:decoration-accent-ink disabled:opacity-35"
    >
      <Icon className="size-4" aria-hidden />
      {children}
    </button>
  );
}
