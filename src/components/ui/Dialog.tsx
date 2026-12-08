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
  /**
   * `xl` for content to look at (a photo under review): a column as tall as the
   * window at most, where the content (one element, itself a flex column) takes
   * the room left, so the part of it that may shrink does, not the buttons.
   */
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
        "dialog-sheet",
        size === "md" ? "max-w-md" : "max-h-[calc(100dvh-2rem)] max-w-5xl flex-col open:flex",
        "motion-safe:open:animate-[dialog-in_120ms_ease-out]",
        className,
      )}
    >
      <h2 id={titleId} className="pr-2 font-display text-[1.375rem] leading-tight text-ink">
        {title}
      </h2>
      {/* Always rendered: a live region hidden while empty may miss its first announcement. */}
      <div ref={slot} className="[&>div:not(:empty)]:mt-3" />
      {children && <div className={cn("mt-3 space-y-3 text-[15px] text-pretty text-ink-soft", size === "xl" && "flex min-h-0 flex-1 flex-col")}>{children}</div>}
      {/* Wraps instead of overflowing with long labels: see .dialog-actions in globals.css. */}
      {footer && <div className="dialog-actions">{footer}</div>}
    </dialog>
  );
}
