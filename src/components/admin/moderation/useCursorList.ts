"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, isAbort } from "@/lib/client/api";

/** Newest-first position: the `createdAt` and id of the last item already shown. */
/** `loves`: with "most loved", the hearts of that item too (the list is ordered by them first). */
export type Cursor = { before: number; beforeId: string | null; loves?: number | null };
export type CursorPage<T> = { items: T[]; next: Cursor | null };
export type LoadPage<T> = (cursor: Cursor | null, signal: AbortSignal) => Promise<CursorPage<T>>;

/**
 * The next page, without the items already shown. A list ordered by something
 * that moves (hearts given between two pages) can send one again; twice in the
 * list would mean two tiles with one key.
 */
function appendNew<T>(items: T[], more: T[]): T[] {
  const idOf = (item: T) => (item as { id?: unknown }).id;
  const shown = new Set(items.map(idOf));
  return [...items, ...more.filter((item) => idOf(item) === undefined || !shown.has(idOf(item)))];
}

type State<T> = { key: string; items: T[]; next: Cursor | null; error?: string; failed: boolean; loadingMore: boolean };

/**
 * A cursor-paginated list that only ever shows the answer to the latest request:
 * changing `key` (the filters) or unmounting aborts the request in flight, so a
 * slow answer for an old filter can't overwrite a newer one.
 */
export function useCursorList<T>(load: LoadPage<T>, key: string) {
  const [state, setState] = useState<State<T>>({ key: "", items: [], next: null, failed: false, loadingMore: false });
  const [version, setVersion] = useState(0);
  const loadRef = useRef(load);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    loadRef.current = load;
  });

  const fetchInto = useCallback(async (requestKey: string, cursor: Cursor | null) => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    try {
      const page = await loadRef.current(cursor, request.signal);
      if (request.signal.aborted) return;
      setState((s) => ({ key: requestKey, items: cursor ? appendNew(s.items, page.items) : page.items, next: page.next, failed: false, loadingMore: false }));
    } catch (error) {
      if (isAbort(error) || request.signal.aborted) return;
      const code = error instanceof ApiError ? error.code : "generic";
      // A failed first page has nothing to show; a failed "load more" keeps what is there.
      setState((s) => (cursor ? { ...s, error: code, loadingMore: false } : { key: requestKey, items: [], next: null, error: code, failed: true, loadingMore: false }));
    }
  }, []);

  const requestKey = `${key}#${version}`;
  useEffect(() => {
    void fetchInto(requestKey, null);
    return () => controller.current?.abort();
  }, [requestKey, fetchInto]);

  const current = state.key === requestKey;
  const loadMore = useCallback(() => {
    if (!state.next || state.loadingMore) return;
    setState((s) => ({ ...s, loadingMore: true, error: undefined }));
    void fetchInto(requestKey, state.next);
  }, [state.next, state.loadingMore, fetchInto, requestKey]);

  return {
    /** Empty while the first page for new filters loads: never the previous filter's items. */
    items: current ? state.items : [],
    status: !current ? ("loading" as const) : state.failed ? ("error" as const) : ("ready" as const),
    error: current ? state.error : undefined,
    hasMore: current && state.next !== null,
    loadingMore: current && state.loadingMore,
    loadMore,
    /** Fetches the first page again, from scratch. */
    reload: useCallback(() => setVersion((v) => v + 1), []),
    /** Applies a local change (after an action the server confirmed), keeping loaded pages and scroll. */
    mutate: useCallback((change: (items: T[]) => T[]) => setState((s) => ({ ...s, items: change(s.items) })), []),
  };
}
