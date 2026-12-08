"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useT } from "@/components/I18nProvider";
import { cn, Select } from "@/components/ui";

export interface OutlineSection {
  id: string;
  label: string;
  danger?: boolean;
}

function goTo(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
  // A screen reader carries on from the section, not from the picker.
  if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll: true });
  history.replaceState(history.state, "", `#${id}`);
}

/**
 * A long page's sections, to jump between them; the one on screen is followed as
 * you scroll. Beside the page on wide screens; on narrower ones a picker that
 * stays under the top bar, so no section is out of reach. `wide` keeps the
 * picker up to `lg`, for pages whose content needs the room (the Share tab).
 */
export function SettingsOutline({ sections, wide = false }: { sections: OutlineSection[]; wide?: boolean }) {
  const t = useT();
  const [active, setActive] = useState(sections[0]?.id);
  const pickerId = useId();
  // Callers build the list on each render: the observer follows the ids, not the array.
  const ids = sections.map((s) => s.id).join(" ");
  // A jump wins over the observer until the scroll it started is over.
  const jumping = useRef(0);
  // The observer's choice, re-run once a jump's lock is over: a short scroll (or none) fires
  // no new intersection, and the section really on screen must still win.
  const recheck = useRef<() => void>(() => {});
  const unlock = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(unlock.current), []);

  useEffect(() => {
    const order = ids.split(" ");
    const visible = new Map<string, number>();
    const atBottom = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
    const pick = () => {
      if (Date.now() < jumping.current) return;
      // At the very bottom the last section can be too short to reach the line: it's the one.
      if (atBottom()) return setActive(order[order.length - 1]);
      // The topmost section that's on screen, in page order.
      const first = order.find((id) => (visible.get(id) ?? 0) > 0);
      if (first) setActive(first);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) visible.set(entry.target.id, entry.isIntersecting ? entry.intersectionRatio : 0);
        pick();
      },
      // Below the top bar and, on phones, the picker under it.
      { rootMargin: "-120px 0px -55% 0px", threshold: [0, 0.01] },
    );
    for (const id of order) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }
    recheck.current = pick;
    const onScroll = () => {
      if (atBottom()) pick();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
  }, [ids]);

  const jump = (id: string) => {
    setActive(id);
    jumping.current = Date.now() + 1_000;
    window.clearTimeout(unlock.current);
    unlock.current = window.setTimeout(() => recheck.current(), 1_050);
    goTo(id);
  };

  return (
    <>
      <div className={cn("sticky top-16 z-20 -mx-(--admin-gutter) mb-2 flex items-center gap-3 border-b border-line bg-canvas px-(--admin-gutter) py-2", wide ? "lg:hidden" : "md:hidden")}>
        <label htmlFor={pickerId} className="shrink-0 text-sm font-medium text-ink-muted">
          {t("admin.outline.jump")}
        </label>
        <div className="min-w-0 flex-1">
          <Select
            id={pickerId}
            data-jump
            value={active}
            onChange={(e) => jump(e.target.value)}
            className="h-10 py-1.5 text-sm"
          >
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <nav aria-label={t("admin.form.outline")} className={wide ? "hidden lg:block" : "hidden md:block"}>
        <ul role="list" className="sticky top-26 space-y-0.5 border-l border-line">
          {sections.map((s) => (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  jump(s.id);
                }}
                aria-current={active === s.id ? "location" : undefined}
                className={cn(
                  "-ml-px block border-l-[3px] py-1.5 pl-4 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink",
                  active === s.id ? "border-accent font-semibold text-ink" : "border-transparent text-ink-muted hover:text-ink",
                  s.danger && "text-danger hover:text-danger",
                )}
              >
                {s.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
