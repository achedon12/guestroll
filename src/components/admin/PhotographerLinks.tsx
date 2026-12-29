"use client";

import { Camera, Plus } from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { useT } from "@/components/I18nProvider";
import { useUnsavedChanges } from "./UnsavedChanges";
import { Badge, Button, Card, CardTitle, Field, Input, Switch, useConfirm } from "@/components/ui";
import { EmptyPanel } from "./EmptyPanel";
import { ApiError, api } from "@/lib/client/api";
import { errorText } from "@/lib/i18n/errors";
import type { UploadLinkDto } from "@/lib/uploadLinks";
import { CopyButton, CopyField } from "./CopyField";
import { useAction } from "./useAction";

/** Create, copy and revoke the links a photographer uploads with, without the admin account. */
export function PhotographerLinks({ eventId, baseUrl, locale, initial }: { eventId: string; baseUrl: string; locale: string; initial: UploadLinkDto[] }) {
  const t = useT();
  const [links, setLinks] = useState<UploadLinkDto[]>(initial);
  const [creating, setCreating] = useState(false);
  const [credit, setCredit] = useState("");
  const [days, setDays] = useState(30);
  const [holdForReview, setHoldForReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [created, setCreated] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string>();
  useUnsavedChanges(creating && credit !== "");
  const confirm = useConfirm();
  const action = useAction();

  const load = useCallback(
    () =>
      api<{ links: UploadLinkDto[] }>(`/api/admin/events/${eventId}/upload-links`)
        .then((data) => {
          setLinks(data.links);
          setLoadError(undefined);
        })
        .catch((err: unknown) => setLoadError(errorText(t, err instanceof ApiError ? err.code : undefined))),
    [eventId, t],
  );

  const linkUrl = (token: string) => `${baseUrl}/u/${token}`;
  const date = (ms: number) => new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(ms));

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const res = await api<{ link: UploadLinkDto }>(`/api/admin/events/${eventId}/upload-links`, { body: { credit, expiresInDays: days, holdForReview } });
      setCreated(linkUrl(res.link.token));
      setCreating(false);
      setCredit("");
      await load();
    } catch (err) {
      const tooMany = err instanceof ApiError && err.details?.credit === "too_many";
      setError(tooMany ? t("admin.photographer.tooMany") : errorText(t, err instanceof ApiError ? err.code : undefined));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    if (!(await confirm({ title: t("admin.photographer.revokeTitle"), body: t("admin.photographer.revokeBody"), confirmLabel: t("admin.photographer.revokeButton"), tone: "danger" }))) return;
    const res = await action.run(() => api(`/api/admin/events/${eventId}/upload-links/${id}`, { method: "DELETE" }));
    if (res.ok) await load();
  }

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <CardTitle as="h3">{t("admin.photographer.title")}</CardTitle>
          <p className="max-w-prose text-sm text-ink-muted">{t("admin.photographer.hint")}</p>
        </div>
        {!creating && (
          // Secondary: the gallery links' button is this section's main one.
          <Button size="sm" variant="secondary" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden />
            {t("admin.photographer.create")}
          </Button>
        )}
      </div>

      {created && (
        <div role="status" className="space-y-2 rounded-lg bg-sunken p-3">
          <p className="text-sm font-medium">{t("admin.photographer.created")}</p>
          <CopyField value={created} />
        </div>
      )}

      {creating && (
        <form onSubmit={create} className="grid gap-4 rounded-lg p-3 ring-1 ring-line sm:grid-cols-2 [&>*]:min-w-0">
          <Field label={t("admin.photographer.credit")} hint={t("admin.photographer.creditHint")} error={error}>
            {(field) => <Input {...field} value={credit} onChange={(e) => setCredit(e.target.value)} placeholder={t("admin.import.creditPlaceholder")} maxLength={40} required />}
          </Field>
          <Field label={t("admin.gallery.expiresInDays")} hint={t("admin.form.galleryLinkDaysHint")}>
            {(field) => <Input {...field} type="number" min={0} max={3650} value={days} onChange={(e) => setDays(Number(e.target.value) || 0)} />}
          </Field>
          <div className="sm:col-span-2">
            <Switch label={t("admin.photographer.holdForReview")} hint={t("admin.photographer.holdForReviewHint")} checked={holdForReview} onChange={setHoldForReview} />
          </div>
          <div className="flex justify-end gap-2 sm:col-span-2">
            <Button variant="ghost" onClick={() => setCreating(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" loading={busy}>
              {t("admin.photographer.create")}
            </Button>
          </div>
        </form>
      )}

      {loadError && (
        <p role="alert" className="text-sm text-danger">
          {loadError}
        </p>
      )}
      {links.length === 0 && !created && (
        <EmptyPanel icon={Camera} compact>
          {t("admin.photographer.empty")}
        </EmptyPanel>
      )}
      {links.length > 0 && (
        <ul role="list" className="divide-y divide-line rounded-lg ring-1 ring-line">
          {links.map((link) => {
            // `active` is computed by the server: no clock read during render.
            const expired = !link.revokedAt && !link.active;
            return (
              <li key={link.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
                <Camera className="size-4 shrink-0 text-ink-muted" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{link.credit}</p>
                  <p className="text-sm text-ink-muted tabular-nums">
                    {t(link.photos === 1 ? "admin.photographer.photosOne" : "admin.photographer.photosOther", { n: link.photos })}
                    {", "}
                    {link.expiresAt ? t("admin.gallery.expires", { date: date(link.expiresAt) }) : t("admin.gallery.never")}
                  </p>
                </div>
                {link.holdForReview && <Badge tone="accent">{t("admin.photographer.held")}</Badge>}
                {link.revokedAt ? (
                  <Badge tone="danger">{t("admin.gallery.revoked")}</Badge>
                ) : expired ? (
                  <Badge>{t("admin.gallery.expired")}</Badge>
                ) : (
                  <span className="flex gap-2">
                    <CopyButton value={linkUrl(link.token)} />
                    <Button size="sm" variant="ghost" onClick={() => revoke(link.id)} disabled={action.pending}>
                      {t("admin.gallery.revoke")}
                    </Button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
