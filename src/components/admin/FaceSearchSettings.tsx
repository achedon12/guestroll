"use client";

import { ScanFace, ShieldAlert } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useLocale, useT } from "@/components/I18nProvider";
import { Button, Textarea, useConfirm } from "@/components/ui";
import { api } from "@/lib/client/api";
import type { FaceStatus } from "@/lib/faces";
import { pluralSuffix } from "@/lib/i18n/plural";
import { CopyButton } from "./CopyField";
import { useAction } from "./useAction";

/** How often the status refreshes while photos are being analysed. */
const POLL_MS = 4_000;

/**
 * "Find my photos" for one event: off by default; turning it on shows what it
 * takes of the hosts (faces are biometric data) and needs their explicit
 * acknowledgement. Then what is analysed, the photos sent before, when the face
 * data goes, and the information text to give the guests.
 */
export function FaceSearchSettings({ eventId, eventName, initial }: { eventId: string; eventName: string; initial: FaceStatus }) {
  const t = useT();
  const locale = useLocale();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const ackId = useId();
  const [status, setStatus] = useState(initial);
  const [asking, setAsking] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [ackError, setAckError] = useState(false);
  const days = status.keepDays;
  const plural = pluralSuffix(locale, days);

  const working = status.indexing && status.indexed < status.photos;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => {
      api<{ status: FaceStatus }>(`/api/admin/events/${eventId}/faces`)
        .then((res) => setStatus(res.status))
        .catch(() => {});
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [working, eventId]);

  async function turnOn() {
    if (!acknowledged) return setAckError(true);
    const result = await run(() => api<{ status: FaceStatus }>(`/api/admin/events/${eventId}/faces`, { method: "PUT", body: { enabled: true, acknowledged: true } }));
    if (!result.ok) return;
    setStatus(result.value.status);
    setAsking(false);
  }

  async function turnOff() {
    const ok = await confirm({ title: t("faces.admin.offTitle"), body: t("faces.admin.offBody"), confirmLabel: t("faces.admin.turnOff"), tone: "danger" });
    if (!ok) return;
    const result = await run(() => api<{ status: FaceStatus }>(`/api/admin/events/${eventId}/faces`, { method: "PUT", body: { enabled: false } }), { success: t("faces.admin.turnedOff") });
    if (result.ok) {
      setStatus(result.value.status);
      setAcknowledged(false);
    }
  }

  async function indexEarlier() {
    const result = await run(() => api<{ status: FaceStatus }>(`/api/admin/events/${eventId}/faces`, { body: { action: "index-existing" } }));
    if (result.ok) setStatus(result.value.status);
  }

  const template = t(`faces.admin.template${plural}`, { event: eventName, n: days });
  const date = (ms: number) => new Intl.DateTimeFormat(locale, { dateStyle: "long" }).format(new Date(ms));

  if (!status.available) return <p className="text-[15px] text-ink-muted">{t("faces.admin.instanceOff")}</p>;

  return (
    <div className="space-y-5 text-[15px]">
      {!status.enabled && !asking && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 flex-1 basis-60 text-ink-muted">{t("faces.admin.off")}</p>
          <Button variant="secondary" onClick={() => setAsking(true)}>
            <ScanFace className="size-4" aria-hidden />
            {t("faces.admin.turnOn")}
          </Button>
        </div>
      )}

      {!status.enabled && asking && (
        <div className="space-y-3 rounded-xl bg-surface p-4 ring-1 ring-line" role="group" aria-labelledby={`${ackId}-title`}>
          <h3 id={`${ackId}-title`} className="flex items-center gap-2 font-bold text-ink">
            <ShieldAlert className="size-5 shrink-0 text-danger" aria-hidden />
            {t("faces.admin.warningTitle")}
          </h3>
          <p className="text-ink-soft">{t("faces.admin.warningLead")}</p>
          <ul className="list-disc space-y-1 pl-5 text-ink-soft">
            <li>{t("faces.admin.duty1")}</li>
            <li>{t("faces.admin.duty2")}</li>
            <li>{t("faces.admin.duty3")}</li>
          </ul>
          <p className="text-ink-soft">{t(`faces.admin.facts${plural}`, { n: days })}</p>
          <label htmlFor={ackId} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg bg-canvas p-3 font-medium text-ink ring-1 ring-line">
            <input
              id={ackId}
              type="checkbox"
              className="mt-0.5 size-5 shrink-0 accent-[var(--color-ink)]"
              checked={acknowledged}
              aria-invalid={ackError || undefined}
              onChange={(e) => {
                setAcknowledged(e.target.checked);
                setAckError(false);
              }}
            />
            <span>{t("faces.admin.acknowledge")}</span>
          </label>
          {ackError && (
            <p role="alert" className="text-sm font-medium text-danger">
              {t("faces.consentNeeded")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button onClick={turnOn} loading={pending}>
              {t("faces.admin.confirm")}
            </Button>
            <Button variant="ghost" onClick={() => setAsking(false)}>
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      )}

      {status.enabled && (
        <div className="space-y-2">
          <p className="font-medium text-ink">{t("faces.admin.on")}</p>
          {status.privateAlbum ? (
            <p className="text-ink-muted">{t("faces.admin.privateAlbum")}</p>
          ) : status.expired ? (
            <p className="text-ink-muted">{t("faces.admin.expired")}</p>
          ) : (
            <>
              <p className="text-ink-soft" aria-live="polite">
                {t("faces.admin.progress", { indexed: status.indexed, photos: status.photos, faces: status.faces })} {working && t("faces.admin.working")}
              </p>
              {status.earlier > 0 && (
                <div className="flex flex-wrap items-center gap-3">
                  <p className="min-w-0 flex-1 basis-60 text-ink-muted">{t(`faces.admin.earlier${pluralSuffix(locale, status.earlier)}`, { n: status.earlier })}</p>
                  <Button variant="secondary" size="sm" onClick={indexEarlier} loading={pending}>
                    {t("faces.admin.indexEarlier")}
                  </Button>
                </div>
              )}
              {status.afterEvent && <p className="text-ink-muted">{t("faces.admin.afterEvent")}</p>}
              {status.expiresAt !== null && <p className="text-ink-muted">{t("faces.admin.expires", { date: date(status.expiresAt) })}</p>}
            </>
          )}
          <Button variant="danger" size="sm" onClick={turnOff} loading={pending}>
            {t("faces.admin.turnOff")}
          </Button>
        </div>
      )}

      <details className="group rounded-xl bg-surface ring-1 ring-line">
        <summary className="flex min-h-11 cursor-pointer items-center px-4 py-2 font-medium text-ink">{t("faces.admin.templateTitle")}</summary>
        <div className="space-y-3 px-4 pb-4">
          <p className="text-sm text-ink-muted">{t("faces.admin.templateHint")}</p>
          <Textarea readOnly value={template} rows={12} aria-label={t("faces.admin.templateTitle")} className="text-sm" />
          <CopyButton value={template} label={t("faces.admin.copyTemplate")} />
        </div>
      </details>
    </div>
  );
}
