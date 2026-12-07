"use client";

import { useContext, useEffect, useId, useRef, type ReactNode } from "react";
import { cn } from "./cn";
import { NoticeSlotContext } from "./Notice";

interface DialogProps {
  open: boolean;
  /** Called however the dialog closes: Escape, a button, or `open` turning false. */
  onClose: () => void;
  title: ReactNode;
  children?: ReactNode;
  /** Buttons, laid out at the bottom right (stacked full width on narrow phones). */
  footer?: ReactNode;
  className?: string;
  /** `xl` for content to look at (a photo under review). */
  size?: "md" | "xl";
}

/**
 * A modal over the native `<dialog>`: `showModal()` gives the top layer, an inert
 * page behind, Escape and focus inside for free. Focus goes back to whatever
 * opened it.
 */
export function Dialog({ open, onClose, title, children, footer, className, size = "md" }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const slot = useRef<HTMLDivElement>(null);
  const addSlot = useContext(NoticeSlotContext);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
    } else if (!open && dialog.open) dialog.close();
  }, [open]);

  // While open, results of actions show in here: the page behind is inert.
  useEffect(() => {
    if (!open || !addSlot || !slot.current) return;
    return addSlot(slot.current);
  }, [open, addSlot]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={() => {
        onClose();
        opener.current?.focus();
      }}
      className={cn(
        "m-auto w-[calc(100%-2rem)] rounded-xl bg-surface p-5 text-ink shadow-xl ring-1 ring-line backdrop:bg-ink/40",
        size === "md" ? "max-w-md" : "max-w-5xl",
        "motion-safe:open:animate-[dialog-in_120ms_ease-out]",
        className,
      )}
    >
      <h2 id={titleId} className="text-[17px] font-semibold text-ink">
        {title}
      </h2>
      {/* Always rendered: a live region hidden while empty may miss its first announcement. */}
      <div ref={slot} className="[&>div:not(:empty)]:mt-3" />
      {children && <div className="mt-2 space-y-3 text-[15px] text-ink-soft">{children}</div>}
      {footer && <div className="mt-5 flex flex-col-reverse gap-2 min-[400px]:flex-row min-[400px]:justify-end">{footer}</div>}
    </dialog>
  );
}
