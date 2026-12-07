"use client";

import { createContext, useCallback, useContext, useId, useRef, useState, type ReactNode } from "react";
import { useT } from "@/components/I18nProvider";
import { Button } from "./Button";
import { Dialog } from "./Dialog";
import { Input } from "./Field";

export interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  /** A verb naming the consequence ("Delete 12 photos"), never "OK". */
  confirmLabel: string;
  /** The way out, when "Cancel" doesn't say it ("Stay"). */
  cancelLabel?: string;
  tone?: "danger" | "default";
  /** The exact text to type before the button unlocks (an event's name, "restore"…). */
  requireText?: string;
  /** The label of that field. */
  requireLabel?: string;
}

type Confirm = (options: ConfirmOptions) => Promise<boolean>;
const ConfirmContext = createContext<Confirm | null>(null);

/** Mount once: `useConfirm()` then asks before anything irreversible. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const resolver = useRef<((ok: boolean) => void) | null>(null);
  const fieldId = useId();

  const confirm = useCallback<Confirm>((next) => {
    resolver.current?.(false);
    setOptions(next);
    setTyped("");
    setOpen(true);
    return new Promise<boolean>((resolve) => (resolver.current = resolve));
  }, []);

  const settle = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = null;
    setOpen(false);
    // A closed dialog keeps nothing from the last question (names, typed text).
    setOptions(null);
    setTyped("");
  };

  const locked = !!options?.requireText && typed.trim() !== options.requireText.trim();
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Dialog
        open={open}
        onClose={() => settle(false)}
        title={options?.title}
        footer={
          <>
            <Button variant="secondary" onClick={() => settle(false)}>
              {options?.cancelLabel ?? t("common.cancel")}
            </Button>
            <Button variant={options?.tone === "danger" ? "danger" : "primary"} disabled={locked} onClick={() => settle(true)}>
              {options?.confirmLabel}
            </Button>
          </>
        }
      >
        {options?.body && <div>{options.body}</div>}
        {options?.requireText && (
          <div className="space-y-1.5">
            <label htmlFor={fieldId} className="block text-sm font-medium text-ink">
              {options.requireLabel}
            </label>
            <Input
              id={fieldId}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              onKeyDown={(e) => {
                if (e.key === "Enter" && !locked) settle(true);
              }}
            />
          </div>
        )}
      </Dialog>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): Confirm {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm() must be used inside <ConfirmProvider>");
  return confirm;
}
