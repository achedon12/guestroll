"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/components/ui";

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  onSelect?: () => void;
  /** A link (a download): the browser handles it. */
  href?: string;
  disabled?: boolean;
}

/**
 * A button that opens a short list of actions. Arrow keys move, Escape closes
 * and gives focus back, a click outside closes.
 */
export function Menu({ label, trigger, items, align = "end", up = false, triggerClassName }: { label: string; trigger: ReactNode; items: MenuItem[]; align?: "start" | "end"; up?: boolean; triggerClassName: string }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };

  return (
    <div ref={root} className="relative">
      <button ref={button} type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={label} onClick={() => setOpen((o) => !o)} className={triggerClassName}>
        {trigger}
      </button>
      {open && (
        <div
          id={id}
          role="menu"
          aria-label={label}
          onKeyDown={(e) => {
            const items = [...(root.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not([aria-disabled=true])") ?? [])];
            const at = items.indexOf(document.activeElement as HTMLElement);
            if (e.key === "Escape") {
              e.stopPropagation();
              close();
            } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
            } else if (e.key === "Tab") setOpen(false);
          }}
          className={cn(
            "absolute z-40 min-w-48 rounded-lg bg-surface p-1 text-ink shadow-xl ring-1 ring-line",
            align === "end" ? "right-0" : "left-0",
            up ? "bottom-full mb-2" : "top-full mt-1",
          )}
        >
          {items.map((item) => {
            const className = "flex h-11 w-full items-center gap-2 rounded-md px-3 text-left text-sm whitespace-nowrap hover:bg-sunken focus:bg-sunken focus:outline-none sm:h-9 aria-disabled:opacity-50";
            return item.href ? (
              <a key={item.label} role="menuitem" href={item.href} onClick={() => setOpen(false)} className={className}>
                {item.icon}
                {item.label}
              </a>
            ) : (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                aria-disabled={item.disabled || undefined}
                onClick={() => {
                  if (item.disabled) return;
                  close();
                  item.onSelect?.();
                }}
                className={className}
              >
                {item.icon}
                {item.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
