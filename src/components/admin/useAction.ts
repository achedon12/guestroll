"use client";

import { useCallback, useRef, useState } from "react";
import { useT } from "@/components/I18nProvider";
import { useNotice } from "@/components/ui";
import { ApiError, isAbort } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";

/** For loads with nowhere inline to fail: the error becomes a notice. Aborted requests stay silent. */
export function useReportError() {
  const t = useT();
  const notice = useNotice();
  return useCallback(
    (cause: unknown) => {
      if (!isAbort(cause)) notice.error(errorText(t, cause instanceof ApiError ? cause.code : undefined));
    },
    [t, notice],
  );
}

export type ActionResult<T> = { ok: true; value: T } | { ok: false; error?: string };

/**
 * Runs one mutation at a time: a second call while one is pending is ignored
 * (no double submit), and a failure always reaches the user, as a notice unless
 * the caller shows `error` inline (`inline: true`).
 */
export function useAction() {
  const t = useT();
  const notice = useNotice();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const running = useRef(false);

  const run = useCallback(
    async <T>(task: () => Promise<T>, options: { success?: string; inline?: boolean } = {}): Promise<ActionResult<T>> => {
      if (running.current) return { ok: false };
      running.current = true;
      setPending(true);
      setError(undefined);
      try {
        const value = await task();
        if (options.success) notice.success(options.success);
        return { ok: true, value };
      } catch (cause) {
        if (isAbort(cause)) return { ok: false };
        const text = errorText(t, cause instanceof ApiError ? cause.code : undefined);
        setError(text);
        if (!options.inline) notice.error(text);
        return { ok: false, error: text };
      } finally {
        running.current = false;
        setPending(false);
      }
    },
    [t, notice],
  );

  return { run, pending, error };
}
