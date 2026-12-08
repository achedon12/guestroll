import type { ComponentType, ReactNode } from "react";

/**
 * An admin list with nothing in it yet: the icon of what will appear, in the
 * accent tile the home page uses for its features, one line saying what to do,
 * and the action that fills the space when there is one. Its own file rather
 * than a variant of the shared EmptyState: it ships with the panels that use
 * it, not with every page (the guest pages included).
 */
/** `compact` inside a card, where the card already gives the space. */
export function EmptyPanel({ icon: Icon, action, compact, children }: { icon: ComponentType<{ className?: string }>; action?: ReactNode; compact?: boolean; children: ReactNode }) {
  return (
    <div className={compact ? "empty-panel empty-panel-compact" : "empty-panel"}>
      <span aria-hidden className="empty-panel-icon">
        <Icon className="size-6" />
      </span>
      <p>{children}</p>
      {action}
    </div>
  );
}
