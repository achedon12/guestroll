"use client";

import { useId } from "react";
import { cn } from "./cn";

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}

/** Named by its label alone; the hint is its description, read after the name and the state. */
export function Switch({ checked, onChange, label, hint, disabled }: SwitchProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="text-sm">
        <label htmlFor={id} className="block font-medium text-ink">
          {label}
        </label>
        {hint && (
          // Clicking the hint toggles too, as the label does (it used to sit inside the label).
          // Mouse only: the switch itself is the keyboard's target.
          <p id={hintId} onClick={() => !disabled && onChange(!checked)} className="mt-0.5 text-xs text-ink-muted">
            {hint}
          </p>
        )}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-describedby={hintId}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:opacity-50",
          checked ? "bg-ink" : "bg-line-2",
        )}
      >
        <span
          className={cn("absolute top-0.5 left-0.5 size-5 rounded-full bg-surface shadow-sm transition", checked && "translate-x-5")}
        />
      </button>
    </div>
  );
}
