"use client";

import { CalendarClock, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState, useSyncExternalStore, type FormEvent } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { Button, cn, Input, Select } from "@/components/ui";
import { api } from "@/lib/client/api";
import { pluralSuffix } from "@/lib/i18n/plural";
import { MAX_MOMENT_LABEL, MAX_MOMENTS, NO_MOMENT, type Moment } from "@/lib/moments";
import { useUnsavedChanges } from "./UnsavedChanges";
import { useAction } from "./useAction";

export interface MomentsState {
  moments: Moment[];
  /** The zone the hosts picked; null follows the instance's. */
  timeZone: string | null;
  effectiveTimeZone: string;
  instanceTimeZone: string;
  /** Photos per moment id now, `none` for outside every moment. */
  counts: Record<string, number>;
}

/** A row as edited: the day and the times apart, as the hosts think of them. */
interface Row {
  key: string;
  id?: string;
  label: string;
  date: string;
  start: string;
  end: string;
}

const toRow = (m: Moment, i: number): Row => ({ key: m.id || String(i), id: m.id, label: m.label, date: m.start.slice(0, 10), start: m.start.slice(11, 16), end: m.end ? m.end.slice(11, 16) : "" });
const fromRow = (r: Row) => ({ id: r.id, label: r.label.trim(), start: `${r.date}T${r.start}`, end: r.end || null });
const same = (a: Row[], b: Row[]) => JSON.stringify(a.map(fromRow)) === JSON.stringify(b.map(fromRow));

function deviceZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
}

let allZones: string[] | undefined;
function supportedZones(): string[] {
  if (allZones) return allZones;
  try {
    allZones = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    allZones = [];
  }
  return allZones;
}

// The device's zone and the zones it knows are the browser's, not the server's: read once
// hydrated (null and [] on the server), or the page would hydrate with the server's zone.
const noSubscribe = () => () => {};
const NO_ZONES: string[] = [];

/**
 * The programme of the event: a few moments ("Ceremony 15:00", "Dinner
 * 20:00"), each until the next one unless it has its own end. Photos, videos
 * and messages are sorted into them by when they were taken.
 */
export function MomentsEditor({ eventId, eventDate, initial }: { eventId: string; eventDate: string | null; initial: MomentsState }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const ids = useId();
  const [state, setState] = useState(initial);
  const saved = useMemo(() => state.moments.map(toRow), [state.moments]);
  const [rows, setRows] = useState<Row[]>(saved);
  // A new programme starts in the zone of the device the hosts set it up on: the venue's, most of the time.
  const device = useSyncExternalStore(noSubscribe, deviceZone, () => null);
  const known = useSyncExternalStore(noSubscribe, supportedZones, () => NO_ZONES);
  const [picked, setZone] = useState<string | null>(initial.timeZone ?? (initial.moments.length === 0 ? null : initial.effectiveTimeZone));
  const zone = picked ?? device ?? initial.effectiveTimeZone;
  const zoneSaved = state.timeZone ?? state.effectiveTimeZone;
  const dirty = !same(rows, saved) || zone !== zoneSaved;
  useUnsavedChanges(dirty);
  const { run, pending } = useAction();
  const [error, setError] = useState("");
  const options = useMemo(() => [...new Set([zone, state.instanceTimeZone, ...known, "UTC"].filter(Boolean))].sort(), [zone, state.instanceTimeZone, known]);
  const today = eventDate ?? new Date().toISOString().slice(0, 10);

  const patch = (key: string, change: Partial<Row>) => setRows((list) => list.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const add = (label = "") => {
    const last = rows[rows.length - 1];
    // After the last one, an hour later: what a programme usually does next.
    const next = last ? addHour(last.date, last.end || last.start) : { date: today, time: "15:00" };
    setRows((list) => [...list, { key: `new-${Date.now()}-${list.length}`, label, date: next.date, start: next.time, end: "" }]);
  };

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (rows.some((r) => !r.label.trim() || !r.date || !r.start)) return setError(t("admin.moments.incomplete"));
    // The instance's own zone is stored as "none": the event follows it if it changes.
    const timeZone = zone === state.instanceTimeZone && state.timeZone === null ? null : zone;
    const res = await run(() => api<MomentsState>(`/api/admin/events/${eventId}/moments`, { method: "PUT", body: { moments: rows.map(fromRow), timeZone } }), { success: t("admin.moments.saved") });
    if (!res.ok) return;
    setState(res.value);
    setRows(res.value.moments.map(toRow));
    setZone(res.value.timeZone ?? res.value.effectiveTimeZone);
    // The photo filter, the share tab and the book read the programme from the server.
    router.refresh();
  }

  const count = (n: number) => t(`admin.moments.photos${pluralSuffix(locale, n)}`, { n: n.toLocaleString(locale) });
  const outside = state.moments.length > 0 ? (state.counts[NO_MOMENT] ?? 0) : 0;

  return (
    <form onSubmit={save} className="space-y-5" aria-describedby={`${ids}-hint`}>
      <p id={`${ids}-hint`} className="max-w-prose text-sm text-ink-muted">
        {t("admin.moments.hint")}
      </p>
      {rows.length > 0 && (
        <ol aria-label={t("admin.moments.listLabel")} className="divide-y divide-line rounded-lg ring-1 ring-line">
          {rows.map((row, i) => {
            const savedRow = row.id ? state.moments.find((m) => m.id === row.id) : undefined;
            return (
              <li key={row.key} className="grid gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_9.5rem_8rem_8rem_auto] sm:items-end">
                <label className="space-y-1 text-sm">
                  <span className="font-medium">{t("admin.moments.name")}</span>
                  <Input value={row.label} maxLength={MAX_MOMENT_LABEL} required placeholder={t(`admin.moments.examples.${(i % 4) as 0 | 1 | 2 | 3}`)} onChange={(e) => patch(row.key, { label: e.target.value })} />
                </label>
                <div className="grid grid-cols-2 gap-2 sm:contents">
                  <label className="col-span-2 min-w-0 space-y-1 text-sm sm:col-span-1">
                    <span className="font-medium">{t("admin.moments.date")}</span>
                    <Input type="date" value={row.date} required onChange={(e) => patch(row.key, { date: e.target.value })} className="px-2" />
                  </label>
                  <label className="min-w-0 space-y-1 text-sm">
                    <span className="font-medium">{t("admin.moments.start")}</span>
                    <Input type="time" value={row.start} required onChange={(e) => patch(row.key, { start: e.target.value })} className="px-2" />
                  </label>
                  <label className="min-w-0 space-y-1 text-sm">
                    <span className="font-medium">{t("admin.moments.end")}</span>
                    <Input type="time" value={row.end} onChange={(e) => patch(row.key, { end: e.target.value })} className="px-2" aria-describedby={`${ids}-end`} />
                  </label>
                </div>
                <div className="flex items-center justify-between gap-2 sm:justify-end">
                  {savedRow && <span className="text-sm tabular-nums text-ink-muted sm:hidden">{count(state.counts[savedRow.id] ?? 0)}</span>}
                  <Button variant="ghost" size="sm" className="min-h-11 min-w-11" onClick={() => setRows((list) => list.filter((r) => r.key !== row.key))} aria-label={t("admin.moments.remove", { moment: row.label || t("admin.moments.name") })}>
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                </div>
                {savedRow && <p className="hidden text-xs tabular-nums text-ink-muted sm:col-span-5 sm:block">{count(state.counts[savedRow.id] ?? 0)}</p>}
              </li>
            );
          })}
        </ol>
      )}
      <p id={`${ids}-end`} className="text-xs text-ink-muted">
        {t("admin.moments.endHint")}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" className="min-h-11" onClick={() => add()} disabled={rows.length >= MAX_MOMENTS}>
          <Plus className="size-4" aria-hidden />
          {t("admin.moments.add")}
        </Button>
        {rows.length === 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11"
            onClick={() =>
              setRows([0, 1, 2, 3].map((i) => ({ key: `preset-${i}`, label: t(`admin.moments.examples.${i as 0 | 1 | 2 | 3}`), date: today, start: ["15:00", "17:00", "20:00", "23:00"][i], end: "" })))
            }
          >
            <CalendarClock className="size-4" aria-hidden />
            {t("admin.moments.preset")}
          </Button>
        )}
      </div>
      <label className="block max-w-md space-y-1 text-sm">
        <span className="font-medium">{t("admin.moments.timeZone")}</span>
        <Select value={zone} onChange={(e) => setZone(e.target.value)}>
          {options.map((z) => (
            <option key={z} value={z}>
              {z === state.instanceTimeZone ? t("admin.moments.instanceZone", { zone: z }) : z}
            </option>
          ))}
        </Select>
        <span className="block text-xs text-ink-muted">{t("admin.moments.timeZoneHint")}</span>
      </label>
      {state.moments.length > 0 && outside > 0 && <p className="text-sm text-ink-muted">{t(`admin.moments.outside${pluralSuffix(locale, outside)}`, { n: outside.toLocaleString(locale) })}</p>}
      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      <Button type="submit" loading={pending} disabled={!dirty} className={cn(!dirty && "opacity-60")}>
        {t("admin.moments.save")}
      </Button>
    </form>
  );
}

function addHour(date: string, time: string): { date: string; time: string } {
  const d = new Date(`${date}T${time || "15:00"}:00Z`);
  if (Number.isNaN(d.getTime())) return { date, time: "15:00" };
  d.setUTCHours(d.getUTCHours() + 1);
  return { date: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16) };
}

