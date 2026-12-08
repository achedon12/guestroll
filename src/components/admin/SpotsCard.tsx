"use client";

import { ArrowDown, ArrowUp, Check, ChevronDown, Download, ListPlus, MapPin, Pencil, Plus, Printer, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { useUnsavedChanges } from "./UnsavedChanges";
import { Button, buttonClass, Card, CardTitle, cn, Input, useConfirm } from "@/components/ui";
import { api } from "@/lib/client/api";
import { pluralSuffix } from "@/lib/i18n/plural";
import type { SpotDto } from "@/lib/spots";
import { DownloadButton } from "./DownloadButton";
import { Menu } from "./moderation/Menu";
import { useAction } from "./useAction";

/** As on the server (`MAX_SPOTS`): checked here first so the hosts read why, not a generic refusal. */
const MAX_SPOTS = 100;

/**
 * Places of the event, each with its own QR code and printable card: photos,
 * videos and guestbook messages sent after scanning one say where they come
 * from. Ordered by the hosts (the filter, the stats and the cards follow it).
 */
export function SpotsCard({ eventId, initial }: { eventId: string; initial: SpotDto[] }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [spots, setSpots] = useState(initial);
  const [label, setLabel] = useState("");
  const [tables, setTables] = useState("");
  const [editing, setEditing] = useState<{ id: string; label: string } | null>(null);
  // Said after a move: the place moves to its new row, and the focus with it.
  const [said, setSaid] = useState("");
  const confirm = useConfirm();
  useUnsavedChanges(label.trim() !== "" || (editing !== null && editing.label !== spots.find((s) => s.id === editing.id)?.label));
  const { run, pending: busy } = useAction();
  const room = MAX_SPOTS - spots.length;
  // Focus to put back once the row is rendered again (after a rename) or gone (after a delete).
  const refocus = useRef<string | null>(null);
  const focusLater = (id: string) => {
    refocus.current = id;
  };
  useEffect(() => {
    const target = refocus.current && document.getElementById(refocus.current);
    if (!target) return;
    refocus.current = null;
    target.focus();
  });
  const renameId = (spot: string) => `${eventId}-rename-${spot}`;
  const moveId = (spot: string, by: -1 | 1) => `${eventId}-move-${by < 0 ? "up" : "down"}-${spot}`;
  // Touch-sized on a phone: the icon buttons are as wide as they are high.
  const icon = cn(buttonClass("ghost", "sm"), "pointer-coarse:min-w-11");
  const closeEditing = () => {
    if (editing) focusLater(renameId(editing.id));
    setEditing(null);
  };

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!label.trim()) return;
    const res = await run(() => api<{ spot: SpotDto }>(`/api/admin/events/${eventId}/spots`, { body: { label } }));
    if (res.ok) {
      setSpots((list) => [...list, res.value.spot]);
      setLabel("");
      // The photo filter of the Photos tab reads the list from the server.
      router.refresh();
    }
  }

  // "Table 1" to "Table N", leaving out the names already in the list (a second click adds nothing twice).
  const n = Math.floor(Number(tables));
  const taken = new Set(spots.map((s) => s.label.toLocaleLowerCase(locale)));
  const missing = Number.isInteger(n) && n >= 1 && n <= MAX_SPOTS ? Array.from({ length: n }, (_, i) => t("admin.spots.tableN", { n: i + 1 })).filter((l) => !taken.has(l.toLocaleLowerCase(locale))) : [];

  async function addTables(e: FormEvent) {
    e.preventDefault();
    if (missing.length === 0 || missing.length > room) return;
    const success = t(`admin.spots.tablesAdded${pluralSuffix(locale, missing.length)}`, { n: missing.length });
    const res = await run(() => api<{ spots: SpotDto[] }>(`/api/admin/events/${eventId}/spots`, { body: { labels: missing } }), { success });
    if (res.ok) {
      setSpots((list) => [...list, ...res.value.spots]);
      setTables("");
      router.refresh();
    }
  }

  async function rename(e: FormEvent) {
    e.preventDefault();
    if (!editing?.label.trim()) return;
    const res = await run(() => api<{ spot: { id: string; label: string } }>(`/api/admin/events/${eventId}/spots/${editing.id}`, { method: "PATCH", body: { label: editing.label } }));
    if (!res.ok) return;
    setSpots((list) => list.map((s) => (s.id === res.value.spot.id ? { ...s, label: res.value.spot.label } : s)));
    closeEditing();
    router.refresh();
  }

  async function move(index: number, by: -1 | 1) {
    const to = index + by;
    // Not disabled while a request runs (the focused button would lose the focus): ignored.
    if (busy || to < 0 || to >= spots.length) return;
    const before = spots;
    const next = [...spots];
    [next[index], next[to]] = [next[to], next[index]];
    // The focus follows the place: the same arrow on its new row, the other one at an end.
    const end = to === 0 || to === next.length - 1;
    focusLater(moveId(next[to].id, end ? (-by as -1 | 1) : by));
    setSpots(next);
    const res = await run(() => api<{ spots: SpotDto[] }>(`/api/admin/events/${eventId}/spots`, { method: "PUT", body: { ids: next.map((s) => s.id) } }));
    if (!res.ok) return setSpots(before);
    setSpots(res.value.spots);
    setSaid(t("admin.spots.moved", { spot: next[to].label, n: to + 1, total: next.length }));
    router.refresh();
  }

  async function remove(spot: SpotDto) {
    if (busy) return;
    if (!(await confirm({ title: t("admin.spots.deleteTitle", { spot: spot.label }), body: t("admin.spots.deleteBody"), confirmLabel: t("admin.spots.deleteButton"), tone: "danger" }))) return;
    const res = await run(() => api(`/api/admin/events/${eventId}/spots/${spot.id}`, { method: "DELETE" }));
    if (!res.ok) return;
    // The next place's delete button (or the previous one's, or the name field when none is left) takes the focus.
    const index = spots.findIndex((s) => s.id === spot.id);
    const next = spots[index + 1] ?? spots[index - 1];
    focusLater(next ? `${eventId}-delete-${next.id}` : `${eventId}-spot`);
    setSpots((list) => list.filter((s) => s.id !== spot.id));
    router.refresh();
  }

  const qr = (id: string, format: "png" | "svg") => `/api/admin/events/${eventId}/qr?spot=${id}&format=${format}&size=2048&download=1`;
  const poster = (spot: string) => `/admin/events/${eventId}/poster?spot=${spot}`;

  return (
    <Card role="group" aria-labelledby={`${eventId}-spots-title`} className="space-y-5">
      <div className="space-y-1">
        <CardTitle as="h3" id={`${eventId}-spots-title`}>
          {t("admin.spots.title")}
        </CardTitle>
        <p className="max-w-prose text-sm text-ink-muted">{t("admin.spots.hint")}</p>
      </div>

      {spots.length > 0 && (
        <ol aria-label={t("admin.spots.listLabel")} className="divide-y divide-line rounded-lg text-sm ring-1 ring-line">
          {spots.map((spot, index) => (
            <li key={spot.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
              <span className="w-6 shrink-0 text-right font-semibold tabular-nums text-ink-muted" aria-hidden>
                {index + 1}
              </span>
              {editing?.id === spot.id ? (
                <form onSubmit={rename} className="flex min-w-0 flex-1 basis-56 items-center gap-2">
                  <Input
                    value={editing.label}
                    maxLength={40}
                    onChange={(e) => setEditing({ ...editing, label: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key !== "Escape") return;
                      e.preventDefault();
                      closeEditing();
                    }}
                    aria-label={t("admin.spots.label")}
                    autoFocus
                    className="h-8 py-1"
                  />
                  <Button type="submit" size="sm" variant="ghost" className="pointer-coarse:min-w-11" aria-label={t("common.save")} disabled={busy}>
                    <Check className="size-4" aria-hidden />
                  </Button>
                  <Button size="sm" variant="ghost" className="pointer-coarse:min-w-11" onClick={closeEditing} aria-label={t("common.cancel")}>
                    <X className="size-4" aria-hidden />
                  </Button>
                </form>
              ) : (
                <>
                  <span className="flex min-w-0 flex-1 basis-40 items-baseline gap-x-2">
                    <MapPin className="size-4 shrink-0 self-center text-ink-muted" aria-hidden />
                    <span className="truncate font-medium">{spot.label}</span>
                    <span className="shrink-0 tabular-nums text-ink-muted">{t(`admin.spots.photos${pluralSuffix(locale, spot.photos)}`, { n: spot.photos.toLocaleString(locale) })}</span>
                  </span>
                  {/* On a phone, a line of its own: printing and downloading on the left, ordering and editing on the right. */}
                  <span className="flex w-full flex-wrap items-center justify-between gap-1 sm:w-auto">
                    <span className="flex items-center gap-1">
                      <a href={poster(spot.id)} target="_blank" className={icon} aria-label={t("admin.spots.printCardOf", { spot: spot.label })}>
                        <Printer className="size-4" aria-hidden />
                        <span className="hidden sm:inline">{t("admin.spots.printCard")}</span>
                      </a>
                      <Menu
                        label={t("admin.spots.downloadOf", { spot: spot.label })}
                        triggerClassName={icon}
                        trigger={
                          <>
                            <Download className="size-4" aria-hidden />
                            <span className="sr-only">{t("admin.spots.downloadOf", { spot: spot.label })}</span>
                            <ChevronDown className="size-3.5 text-ink-muted" aria-hidden />
                          </>
                        }
                        items={[
                          { label: t("admin.spots.png"), href: qr(spot.id, "png") },
                          { label: t("admin.spots.svg"), href: qr(spot.id, "svg") },
                        ]}
                      />
                    </span>
                    <span className="flex items-center gap-1">
                      <Button id={moveId(spot.id, -1)} size="sm" variant="ghost" className="pointer-coarse:min-w-11" onClick={() => move(index, -1)} disabled={index === 0} aria-disabled={busy || undefined} aria-label={t("admin.spots.moveUp", { spot: spot.label })}>
                        <ArrowUp className="size-4" aria-hidden />
                      </Button>
                      <Button id={moveId(spot.id, 1)} size="sm" variant="ghost" className="pointer-coarse:min-w-11" onClick={() => move(index, 1)} disabled={index === spots.length - 1} aria-disabled={busy || undefined} aria-label={t("admin.spots.moveDown", { spot: spot.label })}>
                        <ArrowDown className="size-4" aria-hidden />
                      </Button>
                      <Button id={renameId(spot.id)} size="sm" variant="ghost" className="pointer-coarse:min-w-11" onClick={() => setEditing({ id: spot.id, label: spot.label })} aria-label={t("admin.spots.rename", { spot: spot.label })}>
                        <Pencil className="size-4" aria-hidden />
                      </Button>
                      <Button id={`${eventId}-delete-${spot.id}`} size="sm" variant="ghost" className="pointer-coarse:min-w-11" onClick={() => remove(spot)} aria-disabled={busy || undefined} aria-label={t("admin.spots.delete", { spot: spot.label })}>
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    </span>
                  </span>
                </>
              )}
            </li>
          ))}
        </ol>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>

      <div className="grid gap-4 md:grid-cols-2 [&>*]:min-w-0">
        <form onSubmit={add} className="space-y-1.5">
          <label htmlFor={`${eventId}-spot`} className="block text-sm font-medium">
            {t("admin.spots.label")}
          </label>
          <div className="flex gap-2">
            <Input id={`${eventId}-spot`} value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} placeholder={t("admin.spots.placeholder")} />
            <Button type="submit" variant="secondary" loading={busy} disabled={!label.trim() || room <= 0}>
              <Plus className="size-4" aria-hidden />
              {t("admin.spots.add")}
            </Button>
          </div>
        </form>
        <form onSubmit={addTables} className="space-y-1.5">
          <label htmlFor={`${eventId}-tables`} className="block text-sm font-medium">
            {t("admin.spots.tablesLabel")}
          </label>
          <div className="flex flex-wrap gap-2">
            <Input id={`${eventId}-tables`} type="number" inputMode="numeric" min={1} max={MAX_SPOTS} value={tables} onChange={(e) => setTables(e.target.value)} placeholder="12" aria-describedby={`${eventId}-tables-hint`} className="max-w-24 shrink-0" />
            <Button type="submit" variant="secondary" loading={busy} disabled={missing.length === 0 || missing.length > room} className="min-w-0 max-w-full">
              <ListPlus className="size-4" aria-hidden />
              <span className="min-w-0 truncate">{n >= 1 && n <= MAX_SPOTS ? t("admin.spots.addTables", { n }) : t("admin.spots.addTablesEmpty")}</span>
            </Button>
          </div>
          <p id={`${eventId}-tables-hint`} className="text-xs text-ink-muted">
            {missing.length > room ? t("admin.spots.tooMany", { n: MAX_SPOTS }) : t("admin.spots.tablesHint")}
          </p>
        </form>
      </div>

      {spots.length > 0 && (
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2 border-t border-line pt-4">
          <a href={poster("all")} target="_blank" className={buttonClass("secondary", "md")}>
            <Printer className="size-4" aria-hidden />
            {t("admin.spots.printAll", { n: spots.length })}
          </a>
          <DownloadButton href={`/api/admin/events/${eventId}/spots/qr`} preparing={t("admin.downloadState.preparingZip")}>
            <Download className="size-4" aria-hidden />
            {t("admin.spots.downloadAll")}
          </DownloadButton>
        </div>
      )}
    </Card>
  );
}
