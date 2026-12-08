"use client";

import { X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/components/I18nProvider";
import { cn } from "./cn";

export interface NoticeInput {
  text: string;
  tone?: "ok" | "error";
  /** Only where an inverse exists (hide ↔ show, favorite ↔ unfavorite); deletes never get one. */
  action?: { label: string; onClick: () => void };
}
type Notice = NoticeInput & { id: number };
type NoticeApi = { show: (notice: NoticeInput) => void; success: (text: string, action?: NoticeInput["action"]) => void; error: (text: string) => void };

const NoticeContext = createContext<NoticeApi | null>(null);
/**
 * An open modal dialog makes the rest of the page inert and covers it: it hands
 * the provider a slot of its own, and notices show there (the top-most dialog's)
 * so they stay readable, announced and clickable.
 */
export const NoticeSlotContext = createContext<((slot: HTMLElement) => () => void) | null>(null);
const SUCCESS_MS = 5000;

/**
 * The one live region for results of actions. Successes leave after 5 s (not
 * while hovered or focused); errors stay until dismissed.
 */
export function NoticeProvider({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const [slots, setSlots] = useState<HTMLElement[]>([]);
  const addSlot = useCallback((slot: HTMLElement) => {
    setSlots((list) => [...list, slot]);
    return () => setSlots((list) => list.filter((s) => s !== slot));
  }, []);
  const slot = slots.at(-1);
  const next = useRef(0);
  const dismiss = useCallback((id: number) => setNotices((list) => list.filter((n) => n.id !== id)), []);
  const api = useMemo<NoticeApi>(() => {
    const show = (notice: NoticeInput) => setNotices((list) => [...list.slice(-2), { ...notice, id: ++next.current }]);
    return { show, success: (text, action) => show({ text, tone: "ok", action }), error: (text) => show({ text, tone: "error" }) };
  }, []);

  const items = notices.map((notice) => <NoticeItem key={notice.id} notice={notice} onDismiss={() => dismiss(notice.id)} />);
  return (
    <NoticeContext.Provider value={api}>
      <NoticeSlotContext.Provider value={addSlot}>{children}</NoticeSlotContext.Provider>
      {slot ? (
        // In the dialog's flow, under its title: nothing of the dialog is covered.
        createPortal(
          <div aria-live="polite" className="flex flex-col gap-2 *:max-w-none">
            {items}
          </div>,
          slot,
        )
      ) : (
        // Above the selection bar on phones (it sits at the bottom), bottom right on wider screens.
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:items-end"
        >
          {items}
        </div>
      )}
    </NoticeContext.Provider>
  );
}

function NoticeItem({ notice, onDismiss }: { notice: Notice; onDismiss: () => void }) {
  const t = useT();
  const [held, setHeld] = useState(false);
  const error = notice.tone === "error";
  useEffect(() => {
    if (error || held) return;
    const timer = setTimeout(onDismiss, SUCCESS_MS);
    return () => clearTimeout(timer);
  }, [error, held, onDismiss]);

  return (
    <div
      role={error ? "alert" : "status"}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
      className={cn(
        "pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-xl bg-ink py-2 pr-2 pl-4 text-sm text-canvas shadow-lift motion-safe:animate-[notice-in_150ms_ease-out]",
        error && "ring-2 ring-danger-on-ink",
      )}
    >
      <p className={cn("min-w-0 flex-1 py-1", error && "font-medium")}>{notice.text}</p>
      {notice.action && (
        <button
          type="button"
          onClick={() => {
            notice.action!.onClick();
            onDismiss();
          }}
          className="h-9 shrink-0 rounded-lg px-3 font-semibold underline-offset-2 hover:bg-canvas/15 focus-visible:outline-2 focus-visible:outline-canvas"
        >
          {notice.action.label}
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t("common.close")}
        className="grid size-9 shrink-0 place-items-center rounded-lg hover:bg-canvas/15 focus-visible:outline-2 focus-visible:outline-canvas"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}

export function useNotice(): NoticeApi {
  const api = useContext(NoticeContext);
  if (!api) throw new Error("useNotice() must be used inside <NoticeProvider>");
  return api;
}
