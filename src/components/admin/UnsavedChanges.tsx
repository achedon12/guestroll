"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useT } from "@/components/I18nProvider";
import { useConfirm } from "@/components/ui";

interface UnsavedChanges {
  set: (id: string, dirty: boolean) => void;
  /** Resolves `true` when nothing is unsaved, or the person chose to discard it. */
  confirmLeave: () => Promise<boolean>;
}

const Context = createContext<UnsavedChanges | null>(null);

/** A click that would take the page elsewhere inside the admin, or `null`. */
function leavingLink(e: MouseEvent): URL | null {
  // New tabs, downloads and modified clicks leave this page as it is.
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const link = (e.target as Element | null)?.closest?.("a[href]");
  if (!(link instanceof HTMLAnchorElement)) return null;
  if ((link.target && link.target !== "_self") || link.hasAttribute("download") || /\bexternal\b/.test(link.rel)) return null;
  const url = new URL(link.href, location.href);
  // Another site is a full page load: the browser's own prompt (beforeunload) asks.
  if (url.origin !== location.origin) return null;
  // An anchor on the same page (the outline) keeps the form.
  if (url.pathname === location.pathname && url.search === location.search) return null;
  return url;
}

/**
 * Asks before a click leaves a form with unsaved changes. Next has no way to
 * block its router, so links are caught on the way down (capture phase, before
 * `<Link>` sees them) and followed only once the person chooses to discard.
 * Closing or reloading the tab gets the browser's prompt. The back button isn't
 * covered: Next has already moved by the time a page could ask.
 */
export function UnsavedChangesProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const confirm = useConfirm();
  const router = useRouter();
  const dirty = useRef(new Set<string>());
  const [anyDirty, setAnyDirty] = useState(false);

  const set = useCallback((id: string, isDirty: boolean) => {
    if (isDirty) dirty.current.add(id);
    else dirty.current.delete(id);
    setAnyDirty(dirty.current.size > 0);
  }, []);

  const confirmLeave = useCallback(async () => {
    if (dirty.current.size === 0) return true;
    const ok = await confirm({
      title: t("admin.unsaved.title"),
      body: t("admin.unsaved.body"),
      confirmLabel: t("admin.unsaved.discard"),
      cancelLabel: t("admin.unsaved.stay"),
      tone: "danger",
    });
    if (ok) {
      dirty.current.clear();
      setAnyDirty(false);
    }
    return ok;
  }, [confirm, t]);

  useEffect(() => {
    if (!anyDirty) return;
    const onClick = (e: MouseEvent) => {
      const url = leavingLink(e);
      if (!url) return;
      e.preventDefault();
      e.stopPropagation();
      void confirmLeave().then((ok) => {
        if (!ok) return;
        // Routes (a file, a redirect) are a plain page load; pages go through the router.
        if (url.pathname.startsWith("/api/")) location.assign(url.href);
        else router.push(`${url.pathname}${url.search}${url.hash}`, { scroll: url.pathname !== location.pathname });
      });
    };
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("click", onClick, true);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [anyDirty, confirmLeave, router]);

  const value = useMemo(() => ({ set, confirmLeave }), [set, confirmLeave]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** Marks this form's edits as unsaved while `dirty`: leaving then asks first. */
export function useUnsavedChanges(dirty: boolean) {
  const context = useContext(Context);
  const id = useId();
  useEffect(() => {
    if (!context) return;
    context.set(id, dirty);
    return () => context.set(id, false);
  }, [context, id, dirty]);
}

/** For a button that leaves (sign out): `await confirmLeave()` before going. */
export function useConfirmLeave(): () => Promise<boolean> {
  const context = useContext(Context);
  return context?.confirmLeave ?? (async () => true);
}
