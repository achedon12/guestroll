"use client";

import { Printer, RefreshCw } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useT } from "@/components/I18nProvider";
import { Button, buttonClass, Card, CardTitle, Skeleton, useConfirm } from "@/components/ui";
import { api } from "@/lib/client/api";
import type { AdminEvent } from "@/lib/events";
import { ArchiveCard } from "./ArchiveCard";
import { CopyField } from "./CopyField";
import { EndEventCard } from "./EndEventCard";
import { SettingsOutline } from "./event-form/SettingsOutline";
import { GalleryLinks } from "./GalleryLinks";
import { SlideshowExport } from "./SlideshowExport";
import { WallSettings } from "./WallSettings";
import { SpotsCard } from "./SpotsCard";
import { PhotoBookCard } from "./PhotoBookCard";
import { CloudExportCard } from "./CloudExportCard";
import { LibrarySyncCard } from "./LibrarySyncCard";
import { BoothCard } from "./BoothCard";
import { useAction } from "./useAction";
import type { SpotDto } from "@/lib/spots";
import type { ShareDto } from "@/lib/shares";
import type { UploadLinkDto } from "@/lib/uploadLinks";
import { PhotographerLinks } from "./PhotographerLinks";
import type { CloudExportDto } from "@/lib/cloud/export";
import type { LibraryTargetDto } from "@/lib/library/types";
import type { PhotoBookDto } from "@/lib/book";

// The designer brings the QR encoder (about 25 KB gzip): it loads with this tab
// only, not with every tab of the event page. Rendered on the server as before.
const QrDesigner = dynamic(() => import("./qr/QrDesigner").then((m) => m.QrDesigner), { loading: () => <Skeleton className="h-[34rem]" /> });

/**
 * The tab follows the event's life: before, during, after, then the one thing
 * that can't be undone. Once the event has ended, "after" is what the hosts come
 * for: it goes first.
 */
const SECTIONS = ["invite", "during", "after", "careful"] as const;
const SECTIONS_ENDED = ["after", "invite", "during", "careful"] as const;
type Section = (typeof SECTIONS)[number];

function ShareSection({ id, title, hint, children }: { id: Section; title: string; hint: string; children: ReactNode }) {
  return (
    <section id={`share-${id}`} aria-labelledby={`share-${id}-title`} className="scroll-mt-32 space-y-5 border-t border-line pt-8 first:border-t-0 first:pt-0 focus:outline-none md:pt-10 lg:scroll-mt-24">
      <div className="space-y-1">
        <h2 id={`share-${id}-title`} className="font-display text-2xl">
          {title}
        </h2>
        <p className="max-w-prose text-sm text-ink-muted">{hint}</p>
      </div>
      {children}
    </section>
  );
}

export function SharePanel({
  event,
  url,
  locale,
  purgeAt,
  favoriteCount,
  framed = false,
  spots,
  owner,
  shares,
  uploadLinks,
  cloud,
  library,
  moments = [],
  books = [],
  hasSouvenir = false,
  hasMessages = false,
}: {
  event: AdminEvent;
  url: string;
  locale: string;
  purgeAt: number | null;
  favoriteCount: number;
  /** The event frames its photos, or did: the ZIP offers them without the frame. */
  framed?: boolean;
  spots: SpotDto[];
  owner: boolean;
  shares: ShareDto[];
  /** The photographer links, with the photos each one brought. */
  uploadLinks: UploadLinkDto[];
  cloud: { configured: boolean; exports: CloudExportDto[] };
  /** Owners only: null for organizers. */
  library: LibraryTargetDto[] | null;
  /** The programme's moments, earliest first (empty without one). */
  moments?: { id: string; label: string }[];
  books?: PhotoBookDto[];
  hasSouvenir?: boolean;
  /** The guestbook holds a visible written message: the book may print them. */
  hasMessages?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const hasFavorites = favoriteCount > 0;

  async function rotate() {
    const ok = await confirm({ title: t("admin.share.rotateTitle"), body: t("admin.share.rotateBody"), confirmLabel: t("admin.share.rotate"), tone: "danger" });
    if (!ok) return;
    const res = await run(() => api(`/api/admin/events/${event.id}/rotate`, { method: "POST" }), { success: t("admin.share.rotated") });
    if (res.ok) router.refresh();
  }

  const section = (id: Section) => ({ id, title: t(`admin.shareTab.sections.${id}`), hint: t(`admin.shareTab.hints.${id}`) });
  // Chosen once per visit: ending the event from this page must not move the
  // card that just reported it (and its one-time gallery password) off screen.
  const [order] = useState(() => (event.endedAt ? SECTIONS_ENDED : SECTIONS));

  const content: Record<Section, ReactNode> = {
    invite: (
      <ShareSection key="invite" {...section("invite")}>
        <Card className="space-y-3">
          <CardTitle as="h3">{t("admin.share.title")}</CardTitle>
          <p className="text-sm text-ink-muted">{t("admin.share.hint")}</p>
          <CopyField value={url} />
        </Card>

        {/* Keyed on the slug: a new link means a new code, so the designer restarts from it. */}
        <QrDesigner key={event.slug} event={event} url={url} />

        <SpotsCard eventId={event.id} initial={spots} />

        <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
          <Card className="flex flex-col justify-between gap-4">
            <div className="space-y-1">
              <CardTitle as="h3">{t("admin.share.poster")}</CardTitle>
              <p className="text-sm text-ink-muted">{t("admin.shareTab.posterHint")}</p>
            </div>
            <a href={`/admin/events/${event.id}/poster`} target="_blank" className={buttonClass("secondary", "md", "self-start")}>
              <Printer className="size-4" aria-hidden />
              {t("admin.shareTab.openPoster")}
            </a>
          </Card>
          <BoothCard eventId={event.id} url={url} initialKey={event.boothKey} />
        </div>
      </ShareSection>
    ),
    during: (
      <ShareSection key="during" {...section("during")}>
        <WallSettings eventId={event.id} initial={event.wallStyle} hasChallenges={event.challenges.length > 0} guestbook={event.guestbookEnabled} hearts={event.sharedAlbum !== "off" && event.guestReactions} hasPlaces={spots.length > 0} hasMoments={moments.length > 0} />
        <EndEventCard eventId={event.id} endedAt={event.endedAt} purgeAt={purgeAt} locale={locale} />
      </ShareSection>
    ),
    after: (
      <ShareSection key="after" {...section("after")}>
        <GalleryLinks eventId={event.id} baseUrl={url.slice(0, url.indexOf("/e/"))} locale={locale} initial={shares} />
        <PhotographerLinks eventId={event.id} baseUrl={url.slice(0, url.indexOf("/e/"))} locale={locale} initial={uploadLinks} />
        <ArchiveCard eventId={event.id} hasFavorites={hasFavorites} hasPlaces={spots.length > 0} hasMoments={moments.length > 0} framed={framed} />
        <PhotoBookCard eventId={event.id} moments={moments} hasFavorites={hasFavorites} hasSouvenir={hasSouvenir} hasMessages={hasMessages} initial={books} />
        <SlideshowExport eventId={event.id} eventName={event.name} eventDate={event.eventDate} accent={event.accentColor} hasFavorites={hasFavorites} />
        <CloudExportCard eventId={event.id} hasFavorites={hasFavorites} owner={owner} initial={cloud} />
        {library && <LibrarySyncCard eventId={event.id} initial={library} />}
      </ShareSection>
    ),
    careful: (
      <ShareSection key="careful" {...section("careful")}>
        <Card className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <CardTitle as="h3">{t("admin.share.rotate")}</CardTitle>
            <p className="max-w-prose text-sm text-ink-muted">{t("admin.share.rotateHint")}</p>
          </div>
          <Button variant="secondary" onClick={rotate} loading={pending}>
            <RefreshCw className="size-4" aria-hidden />
            {t("admin.share.rotate")}
          </Button>
        </Card>
      </ShareSection>
    ),
  };

  return (
    <div className="grid gap-x-10 lg:grid-cols-[11rem_minmax(0,1fr)]">
      <SettingsOutline wide sections={order.map((id) => ({ id: `share-${id}`, label: t(`admin.shareTab.sections.${id}`), danger: id === "careful" }))} />
      {/* One primary button per section at most: Save design, the wall, a gallery link. */}
      {/* A readable width on a wide screen: controls stay near their labels. */}
      <div className="min-w-0 max-w-6xl space-y-8 md:space-y-10">{order.map((id) => content[id])}</div>
    </div>
  );
}
