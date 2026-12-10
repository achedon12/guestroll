"use client";

import { useSyncExternalStore } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { resetIn } from "@/lib/demo/countdown";

const TICK = 30_000;

// A tick every 30 seconds keeps "in 3 minutes" true while the page stays open.
const subscribe = (onChange: () => void) => {
  const timer = window.setInterval(onChange, TICK);
  return () => window.clearInterval(timer);
};
const now = () => Math.floor(Date.now() / TICK) * TICK;
const onServer = () => null;

/**
 * When the demo resets, relative to now and in the visitor's own time zone.
 * Both depend on the browser: the server renders nothing here and the
 * browser fills it in after hydration, so the two never disagree.
 */
export function DemoReset({ at }: { at: number }) {
  const t = useT();
  const locale = useLocale();
  const current = useSyncExternalStore(subscribe, now, onServer);
  if (current === null || at <= current) return null;
  const time = new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(at));
  return <>{t("demo.reset", { in: resetIn(locale, at - current), time })} </>;
}
