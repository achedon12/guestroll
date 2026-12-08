import type { ComponentType, ReactNode } from "react";

/**
 * An admin list with nothing in it yet: the icon of what will appear, in the
 * accent tile the home page uses for its features, one line saying what to do,
 * and the action that fills the space when there is one. Its own file rather
 * than a variant of the shared EmptyState: it ships with the panels that use
 * it, not with every page (the guest pages included).
 */
export function EmptyPanel({ icon: Icon, action, children }: { icon: ComponentType<{ className?: string }>; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="empty-panel">
      <span aria-hidden className="empty-panel-icon">
        <Icon className="size-6" />
      </span>
      <p>{children}</p>
      {action}
    </div>
  );
}
