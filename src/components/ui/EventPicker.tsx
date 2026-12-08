"use client";

import { Search } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useT } from "@/components/I18nProvider";
import { Button } from "./Button";
import { Input } from "./Field";

interface EventPickerProps {
  events: { id: string; name: string }[];
  value: string[];
  onChange: (ids: string[]) => void;
  legend: string;
}

/** Events to check among many: a search, the count picked, and "select all matching". */
export function EventPicker({ events, value, onChange, legend }: EventPickerProps) {
  const t = useT();
  const searchId = useId();
  const [query, setQuery] = useState("");
  const chosen = useMemo(() => new Set(value), [value]);
  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return q ? events.filter((e) => e.name.toLocaleLowerCase().includes(q)) : events;
  }, [events, query]);
  const toggle = (id: string) => onChange(chosen.has(id) ? value.filter((v) => v !== id) : [...value, id]);

  return (
    // min-w-0: a fieldset is as wide as its content by default, which scrolled the page sideways on a phone.
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <label htmlFor={searchId} className="sr-only">
            {t("admin.picker.search")}
          </label>
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-muted" aria-hidden />
          <Input id={searchId} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("admin.picker.search")} className="pl-8" />
        </div>
        <Button size="sm" variant="secondary" disabled={shown.length === 0} onClick={() => onChange([...new Set([...value, ...shown.map((e) => e.id)])])}>
          {t("admin.picker.selectMatching", { n: shown.length })}
        </Button>
        <Button size="sm" variant="ghost" disabled={value.length === 0} onClick={() => onChange([])}>
          {t("admin.picker.clear")}
        </Button>
      </div>
      <p className="text-xs text-ink-muted tabular-nums" aria-live="polite">
        {t("admin.picker.selected", { n: value.length, total: events.length })}
      </p>
      <div className="grid max-h-64 gap-0.5 overflow-y-auto rounded-md p-1 ring-1 ring-line sm:grid-cols-2">
        {shown.map((event) => (
          <label key={event.id} className="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[15px] hover:bg-sunken sm:min-h-8">
            <input type="checkbox" className="size-5 shrink-0 accent-[var(--color-ink)]" checked={chosen.has(event.id)} onChange={() => toggle(event.id)} />
            <span className="truncate">{event.name}</span>
          </label>
        ))}
        {shown.length === 0 && <p className="px-2 py-3 text-sm text-ink-muted">{t("admin.picker.none")}</p>}
      </div>
    </fieldset>
  );
}
