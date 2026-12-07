"use client";

import { Printer, RefreshCw } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useT } from "@/components/I18nProvider";
import { Button, buttonClass, Card, CardTitle, Skeleton, useConfirm } from "@/components/ui";
import { api } from "@/lib/client/api";
import type { AdminEvent } from "@/lib/events";
import { CopyField } from "./CopyField";
import { EndEventCard } from "./EndEventCard";
import { GalleryLinks } from "./GalleryLinks";
import { SlideshowExport } from "./SlideshowExport";
import { WallSettings } from "./WallSettings";
import { SpotsCard } from "./SpotsCard";
import { AlbumPdfCard } from "./AlbumPdfCard";
import { CloudExportCard } from "./CloudExportCard";
import { BoothCard } from "./BoothCard";
import { useAction } from "./useAction";
import type { SpotDto } from "@/lib/spots";
import type { ShareDto } from "@/lib/shares";
import type { CloudExportDto } from "@/lib/cloud/export";

// The designer brings the QR encoder (about 25 KB gzip): it loads with this tab
// only, not with every tab of the event page. Rendered on the server as before.
const QrDesigner = dynamic(() => import("./qr/QrDesigner").then((m) => m.QrDesigner), { loading: () => <Skeleton className="h-[34rem]" /> });

export function SharePanel({
  event,
  url,
  locale,
  purgeAt,
  favoriteCount,
  spots,
  owner,
  shares,
  cloud,
}: {
  event: AdminEvent;
  url: string;
  locale: string;
  purgeAt: number | null;
  favoriteCount: number;
  spots: SpotDto[];
  owner: boolean;
  shares: ShareDto[];
  cloud: { configured: boolean; exports: CloudExportDto[] };
}) {
  const t = useT();
  const router = useRouter();
  const confirm = useConfirm();
  const { run, pending } = useAction();

  async function rotate() {
    const ok = await confirm({ title: t("admin.share.rotateTitle"), body: t("admin.share.rotateBody"), confirmLabel: t("admin.share.rotate"), tone: "danger" });
    if (!ok) return;
    const res = await run(() => api(`/api/admin/events/${event.id}/rotate`, { method: "POST" }), { success: t("admin.share.rotated") });
    if (res.ok) router.refresh();
  }

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <CardTitle>{t("admin.share.title")}</CardTitle>
        <p className="text-sm text-ink-muted">{t("admin.share.hint")}</p>
        <CopyField value={url} />
      </Card>

      <EndEventCard eventId={event.id} endedAt={event.endedAt} purgeAt={purgeAt} locale={locale} />

      <GalleryLinks eventId={event.id} baseUrl={url.slice(0, url.indexOf("/e/"))} locale={locale} initial={shares} />

      {/* Keyed on the slug: a new link means a new code, so the designer restarts from it. */}
      <QrDesigner key={event.slug} event={event} url={url} />

      <SpotsCard eventId={event.id} initial={spots} />

      <BoothCard eventId={event.id} url={url} initialKey={event.boothKey} />

      <AlbumPdfCard eventId={event.id} hasFavorites={favoriteCount > 0} />

      <CloudExportCard eventId={event.id} hasFavorites={favoriteCount > 0} owner={owner} initial={cloud} />

      <SlideshowExport eventId={event.id} eventName={event.name} eventDate={event.eventDate} accent={event.accentColor} hasFavorites={favoriteCount > 0} />

      <WallSettings eventId={event.id} initial={event.wallStyle} hasChallenges={event.challenges.length > 0} guestbook={event.guestbookEnabled} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="flex flex-col justify-between gap-4">
          <div className="space-y-1">
            <CardTitle>{t("admin.share.poster")}</CardTitle>
          </div>
          <a href={`/admin/events/${event.id}/poster`} target="_blank" className={buttonClass("secondary")}>
            <Printer className="size-4" aria-hidden />
            {t("admin.share.poster")}
          </a>
        </Card>
        <Card className="flex flex-col justify-between gap-4">
          <div className="space-y-1">
            <CardTitle>{t("admin.share.rotate")}</CardTitle>
            <p className="text-sm text-ink-muted">{t("admin.share.rotateHint")}</p>
          </div>
          <Button variant="secondary" onClick={rotate} loading={pending}>
            <RefreshCw className="size-4" aria-hidden />
            {t("admin.share.rotate")}
          </Button>
        </Card>
      </div>
    </div>
  );
}
