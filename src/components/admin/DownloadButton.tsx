"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, StatusMessage, type ButtonProps } from "@/components/ui";
import { errorText } from "@/lib/i18n/errors";

const PREFIX = "gr_dl_";
const POLL_MS = 300;
/**
 * The album and the ZIP answer as soon as they start streaming, so silence past
 * this means the request never reached the app (network, restart, a proxy's
 * 502): free the button and say so. The backup is built before it answers and
 * passes a longer wait.
 */
export const DOWNLOAD_GIVE_UP_MS = 45_000;

function readCookie(name: string): string | null {
  const hit = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : null;
}

export type DownloadState = { phase: "idle" } | { phase: "preparing" } | { phase: "done"; ok: boolean; text: string };

/**
 * Starts a download the browser streams to disk, and follows it through the
 * cookie the server sets once the file starts or fails (lib/downloadSignal.ts).
 * One at a time: a second click while the first is preparing does nothing, so a
 * double click never renders the same PDF twice.
 */
export function useDownload(messages: Partial<Record<string, string>> = {}, giveUpMs = DOWNLOAD_GIVE_UP_MS) {
  const t = useT();
  // The latest wording per refusal, read when the cookie arrives. A signed-out
  // admin isn't told "Wrong password" (the generic text for unauthorized).
  const wording = useRef(messages);
  useEffect(() => {
    wording.current = { unauthorized: t("admin.downloadState.sessionEnded"), ...messages };
  });
  const [state, setState] = useState<DownloadState>({ phase: "idle" });
  const busy = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const settle = useRef<number | undefined>(undefined);
  useEffect(
    () => () => {
      window.clearInterval(timer.current);
      window.clearTimeout(settle.current);
    },
    [],
  );

  const start = useCallback(
    (href: string) => {
      if (busy.current) return;
      busy.current = true;
      window.clearTimeout(settle.current);
      const token = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join("");
      const link = document.createElement("a");
      link.href = `${href}${href.includes("?") ? "&" : "?"}dl=${token}`;
      link.download = "";
      document.body.append(link);
      link.click();
      link.remove();
      setState({ phase: "preparing" });

      const since = Date.now();
      const finish = (next: DownloadState) => {
        window.clearInterval(timer.current);
        busy.current = false;
        setState(next);
        // "Download started" says its piece, then steps aside; an error stays.
        if (next.phase === "done" && next.ok) settle.current = window.setTimeout(() => setState({ phase: "idle" }), 6_000);
      };
      timer.current = window.setInterval(() => {
        const value = readCookie(PREFIX + token);
        if (value === null) {
          // Nothing heard: free the button rather than hold it, and say what to do.
          if (Date.now() - since > giveUpMs) finish({ phase: "done", ok: false, text: t("admin.downloadState.noAnswer") });
          return;
        }
        document.cookie = `${PREFIX}${token}=; Path=/; Max-Age=0; SameSite=Strict`;
        finish(value === "ok" ? { phase: "done", ok: true, text: t("admin.downloadState.started") } : { phase: "done", ok: false, text: wording.current[value] ?? errorText(t, value) });
      }, POLL_MS);
    },
    [t, giveUpMs],
  );

  return { start, state };
}

/** A download button that says it's preparing, can't be pressed twice, and reports a refusal. */
export function DownloadButton({
  href,
  preparing,
  children,
  variant = "secondary",
  size,
  messages,
  giveUpMs,
  slowHint,
}: {
  href: string;
  /** "Preparing your PDF…": what the wait is for. */
  preparing: string;
  children: ReactNode;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  /** What a refusal means here, by error code ("not_found": nothing to put in it). */
  messages?: Partial<Record<string, string>>;
  /** How long to wait for the file to start, for a download built before it answers. */
  giveUpMs?: number;
  /** Said under "preparing" when the wait can be long. */
  slowHint?: string;
}) {
  const { start, state } = useDownload(messages, giveUpMs);
  const failed = state.phase === "done" && !state.ok;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Button variant={variant} size={size} loading={state.phase === "preparing"} onClick={() => start(href)}>
        {children}
      </Button>
      {/* Always in the page, so the change from "preparing" to "started" is announced. */}
      <p role="status" className={state.phase === "done" ? "text-sm font-medium text-ok" : "text-sm text-ink-muted"}>
        {state.phase === "preparing" ? preparing : state.phase === "done" && state.ok ? state.text : ""}
      </p>
      {slowHint && state.phase === "preparing" && <p className="basis-full text-xs text-ink-muted">{slowHint}</p>}
      <StatusMessage message={failed ? state : undefined} />
    </div>
  );
}
