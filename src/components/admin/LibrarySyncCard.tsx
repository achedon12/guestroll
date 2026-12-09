"use client";

import { Send } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { Badge, Button, Card, CardTitle, Field, Input, SegmentedControl, StatusMessage, Switch } from "@/components/ui";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";
import type { LibraryTargetDto } from "@/lib/library/types";
import { useUnsavedChanges } from "./UnsavedChanges";
import { useReportError } from "./useAction";

/** Sends the event's published photos to the owners' photo libraries (Immich, Nextcloud), with where it stands. Owners only. */
export function LibrarySyncCard({ eventId, initial }: { eventId: string; initial: LibraryTargetDto[] }) {
  const t = useT();
  const report = useReportError();
  const [targets, setTargets] = useState(initial);
  const configured = targets.filter((target) => target.configured);
  const waiting = targets.some((target) => target.enabled && target.pending > 0);

  const load = useCallback(() => api<{ targets: LibraryTargetDto[] }>(`/api/admin/events/${eventId}/library`).then((res) => setTargets(res.targets)).catch(report), [eventId, report]);
  // Follow the queue while photos are on their way; nothing to poll otherwise.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void load(), 3_000);
    return () => clearInterval(timer);
  }, [waiting, load]);

  return (
    <Card id="library" className="scroll-mt-32 space-y-4">
      <div className="space-y-1">
        <CardTitle as="h3">{t("admin.library.cardTitle")}</CardTitle>
        <p className="text-sm text-ink-muted">{configured.length ? t("admin.library.cardHint") : t("admin.library.notConfigured")}</p>
      </div>
      {configured.length === 0 ? (
        <Link href="/admin/settings/data#library" className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">
          {t("admin.library.setUp")}
        </Link>
      ) : (
        <div className="divide-y divide-line">
          {configured.map((target) => (
            <TargetForm key={target.destination} eventId={eventId} target={target} onChange={setTargets} />
          ))}
        </div>
      )}
    </Card>
  );
}

type Draft = Pick<LibraryTargetDto, "enabled" | "auto" | "scope" | "videos" | "album">;
const toDraft = ({ enabled, auto, scope, videos, album }: LibraryTargetDto): Draft => ({ enabled, auto, scope, videos, album });

function TargetForm({ eventId, target, onChange }: { eventId: string; target: LibraryTargetDto; onChange: (targets: LibraryTargetDto[]) => void }) {
  const t = useT();
  const [draft, setDraft] = useState<Draft>(() => toDraft(target));
  const [baseline, setBaseline] = useState(() => JSON.stringify(toDraft(target)));
  const [busy, setBusy] = useState<"save" | "send" | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string }>();
  const [albumError, setAlbumError] = useState(false);
  const dirty = JSON.stringify(draft) !== baseline;
  useUnsavedChanges(dirty);
  const name = t(`admin.library.destinations.${target.destination}`);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  function saved(targets: LibraryTargetDto[]) {
    onChange(targets);
    const mine = targets.find((x) => x.destination === target.destination);
    if (mine) {
      setDraft(toDraft(mine));
      setBaseline(JSON.stringify(toDraft(mine)));
    }
  }

  async function save(e?: FormEvent) {
    e?.preventDefault();
    setBusy("save");
    setMessage(undefined);
    setAlbumError(false);
    try {
      saved((await api<{ targets: LibraryTargetDto[] }>(`/api/admin/events/${eventId}/library`, { method: "PUT", body: { destination: target.destination, ...draft } })).targets);
      setMessage({ ok: true, text: t("common.saved") });
    } catch (err) {
      if (err instanceof ApiError && err.details?.album) setAlbumError(true);
      setMessage({ ok: false, text: errorText(t, err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(null);
    }
  }

  async function sendNow() {
    setBusy("send");
    setMessage(undefined);
    try {
      const res = await api<{ queued: number; targets: LibraryTargetDto[] }>(`/api/admin/events/${eventId}/library/sync`, { body: { destination: target.destination } });
      onChange(res.targets);
      const mine = res.targets.find((x) => x.destination === target.destination);
      setMessage({ ok: true, text: mine && mine.pending > 0 ? t("admin.library.queued", { n: mine.pending }) : t("admin.library.upToDate") });
    } catch (err) {
      setMessage({ ok: false, text: errorText(t, err instanceof ApiError ? err.code : undefined) });
    } finally {
      setBusy(null);
    }
  }

  const tracked = target.sent + target.pending + target.failed > 0;
  return (
    <form onSubmit={save} className="space-y-4 py-5 first:pt-0 last:pb-0" aria-label={name}>
      <Switch label={t("admin.library.enabled", { destination: name })} checked={draft.enabled} onChange={(v) => set("enabled", v)} />
      {draft.enabled && (
        <div className="space-y-4">
          <Field label={t(`admin.library.album.${target.destination}`)} hint={t(`admin.library.albumHint.${target.destination}`)} error={albumError ? t("errors.invalidField") : undefined}>
            {(field) => <Input {...field} value={draft.album} onChange={(e) => set("album", e.target.value)} maxLength={target.destination === "immich" ? 100 : 400} />}
          </Field>
          <div className="space-y-1.5">
            <p className="text-sm font-medium text-ink">
              {t("admin.library.photos")}
            </p>
            <SegmentedControl composite fit name={t("admin.library.photos")} value={draft.scope} options={["visible", "favorites"] as const} onChange={(v) => set("scope", v)} label={(s) => t(`admin.library.scopes.${s}`)} />
          </div>
          <Switch label={t("admin.library.videos")} checked={draft.videos} onChange={(v) => set("videos", v)} />
          <Switch label={t("admin.library.auto")} hint={t("admin.library.autoHint")} checked={draft.auto} onChange={(v) => set("auto", v)} />
          <p className="text-xs text-ink-muted">{t("admin.library.keeps")}</p>
        </div>
      )}
      {target.enabled && tracked && (
        <div className="space-y-1.5 text-sm" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="ok">{t("admin.library.status.sent", { n: target.sent })}</Badge>
            {target.pending > 0 && <Badge tone="neutral">{t("admin.library.status.pending", { n: target.pending })}</Badge>}
            {target.failed > 0 && <Badge tone="danger">{t("admin.library.status.failed", { n: target.failed })}</Badge>}
          </div>
          {target.lastError && <p className="text-danger [overflow-wrap:anywhere]">{t("admin.library.lastError", { error: target.lastError })}</p>}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <StatusMessage message={message} />
        {target.enabled && (
          <Button variant="secondary" onClick={sendNow} loading={busy === "send"} disabled={dirty}>
            <Send className="size-4" aria-hidden />
            {t("admin.library.sendNow")}
          </Button>
        )}
        {dirty && (
          <Button type="submit" loading={busy === "save"}>
            {t("common.save")}
          </Button>
        )}
      </div>
    </form>
  );
}
