"use client";

import { useCallback, useRef, useState } from "react";

/**
 * Selected ids, with shift-click ranges: `toggleRange` selects everything between
 * the last toggled item and this one, in the order of `order` (the list as shown).
 */
export function useSelection(order: readonly string[]) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const anchor = useRef<string | null>(null);

  const toggle = useCallback((id: string) => {
    anchor.current = id;
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleRange = useCallback(
    (id: string) => {
      const from = anchor.current ? order.indexOf(anchor.current) : -1;
      const to = order.indexOf(id);
      if (from < 0 || to < 0) return toggle(id);
      anchor.current = id;
      const [start, end] = from < to ? [from, to] : [to, from];
      setSelected((s) => new Set([...s, ...order.slice(start, end + 1)]));
    },
    [order, toggle],
  );

  const selectAll = useCallback((ids: readonly string[]) => setSelected(new Set(ids)), []);
  const clear = useCallback(() => {
    anchor.current = null;
    setSelected(new Set());
  }, []);

  return { selected, toggle, toggleRange, selectAll, clear, count: selected.size };
}
