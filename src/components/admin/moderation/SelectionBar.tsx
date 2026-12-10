"use client";

import { Check, CircleCheck, Crown, EllipsisVertical, EyeOff, Star, StarOff, Trash2, X } from "lucide-react";
import { useT } from "@/components/I18nProvider";
import { cn } from "@/components/ui";
import { Menu } from "./Menu";

export type BulkAction = "approve" | "hide" | "favorite" | "unfavorite" | "delete" | "keep" | "keepBest";

const ACTIONS = [
  // "To review" only (see ModerationPanel): keep (the flags are dealt with), keep the best of each group.
  { action: "keep", icon: CircleCheck },
  { action: "approve", icon: Check },
  { action: "hide", icon: EyeOff },
  { action: "favorite", icon: Star, secondary: true },
  { action: "unfavorite", icon: StarOff, secondary: true },
  { action: "keepBest", icon: Crown },
  { action: "delete", icon: Trash2 },
] as const;

const DEFAULT_ACTIONS: readonly BulkAction[] = ["approve", "hide", "favorite", "unfavorite", "delete"];

/**
 * Appears once items are selected; sticks to the bottom of the screen so it stays
 * in reach on a phone. One line there: the count, the three common actions as
 * icons, the rest under "More".
 */
export function SelectionBar({
  count,
  busy,
  onAction,
  onClear,
  actions = DEFAULT_ACTIONS,
}: {
  count: number;
  busy: boolean;
  onAction: (action: BulkAction) => void;
  onClear: () => void;
  actions?: readonly BulkAction[];
}) {
  const t = useT();
  if (count === 0) return null;
  const shown = ACTIONS.filter((a) => actions.includes(a.action));
  const more = shown.filter((a) => "secondary" in a);
  // No display utility here: `cn` doesn't merge classes, so "hidden" next to "inline-flex" would lose.
  const look = "h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg px-2.5 text-sm font-medium transition-colors hover:bg-canvas/15 focus-visible:outline-2 focus-visible:outline-canvas disabled:opacity-50 sm:h-9 sm:px-3";
  const item = `inline-flex ${look}`;
  return (
    <div className="sticky bottom-[calc(1rem+env(safe-area-inset-bottom))] z-20 mx-auto flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-xl bg-ink p-1 pl-3 text-canvas shadow-xl sm:gap-1 sm:p-1.5 sm:pl-3">
      {/* Its own row on a narrow phone: see .selection-count in globals.css. */}
      <span className="selection-count">{t("admin.moderation.selected", { n: count })}</span>
      {shown.map(({ action, icon: Icon, ...rest }) => (
        <button
          key={action}
          type="button"
          onClick={() => onAction(action)}
          disabled={busy}
          className={cn(look, "secondary" in rest ? "hidden sm:inline-flex" : "inline-flex", action === "delete" && "text-danger-on-ink")}
        >
          <Icon className="size-4 shrink-0" aria-hidden />
          <span className="sr-only sm:not-sr-only">{t(`admin.moderation.${action}`)}</span>
        </button>
      ))}
      {more.length > 0 && (
        <div className="sm:hidden">
          <Menu
            label={t("admin.moderation.more")}
            up
            trigger={<EllipsisVertical className="size-4" aria-hidden />}
            triggerClassName={item}
            items={more.map(({ action, icon: Icon }) => ({ label: t(`admin.moderation.${action}`), icon: <Icon className="size-4" aria-hidden />, onSelect: () => onAction(action), disabled: busy }))}
          />
        </div>
      )}
      <button type="button" onClick={onClear} aria-label={t("common.cancel")} className={item}>
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
