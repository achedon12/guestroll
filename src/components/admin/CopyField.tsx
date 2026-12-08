"use client";

import { Check, Copy, X } from "lucide-react";
import { useState } from "react";
import { useT } from "@/components/I18nProvider";
import { Button } from "@/components/ui";

/** Copies to the clipboard, and says so only when it worked (plain HTTP or a denied permission fail). */
export async function copyText(value: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}

export function CopyButton({ value, label, size = "sm" }: { value: string; label?: string; size?: "sm" | "md" }) {
  const t = useT();
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <Button
      size={size}
      variant="secondary"
      onClick={async () => {
        setState((await copyText(value)) ? "copied" : "failed");
        setTimeout(() => setState("idle"), 2000);
      }}
    >
      {state === "copied" ? <Check className="size-4" aria-hidden /> : state === "failed" ? <X className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      <span aria-live="polite">{state === "copied" ? t("common.copied") : state === "failed" ? t("common.copyFailed") : (label ?? t("common.copy"))}</span>
    </Button>
  );
}

export function CopyField({ value, label }: { value: string; label?: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-canvas p-1.5 pl-3 ring-1 ring-line">
      {/* Selectable, so it can still be copied by hand when the clipboard is refused. */}
      <code className="min-w-0 flex-1 truncate font-sans text-sm text-ink-soft select-all">{value}</code>
      <CopyButton value={value} label={label} />
    </div>
  );
}
