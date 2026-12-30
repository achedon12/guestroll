import { ExternalLink } from "lucide-react";
import { DeleteEvent } from "@/components/admin/DeleteEvent";
import { DuplicateEvent } from "@/components/admin/DuplicateEvent";
import { EventForm, FaceSearchSettings, GamesPanel, GuestbookPanel, GuestPagePanel, ModerationPanel, SharePanel, SouvenirPanel, StatsPanel } from "@/components/admin/EventPanels";
import { EventTabs } from "@/components/admin/EventTabs";
import { SettingsOutline } from "@/components/admin/event-form/SettingsOutline";
import { SettingsSection } from "@/components/admin/settings/SettingsSection";
import { PageHeader } from "@/components/admin/PageHeader";
import { countMessages } from "@/lib/messages";
import { purgeDate } from "@/lib/retention";
import { listExports, toCloudExportDto } from "@/lib/cloud/export";
import { listBooks, toPhotoBookDto } from "@/lib/book";
import { souvenirPhotosForPage } from "@/lib/souvenir";
import { momentsStateFor } from "@/lib/eventMoments";
import { MomentsEditor } from "@/components/admin/MomentsEditor";
import { activeDestination } from "@/lib/cloud/destination";
import { listTargets } from "@/lib/library/sync";
import { listShareLinks, toShareDto } from "@/lib/shares";
import { photographerLinks } from "@/lib/uploadLinks";
import { countFavorites, countPending, countPendingInScope, countVisiblePhotos, hasUnframedPhotos } from "@/lib/photos";
import { SupportCard } from "@/components/support/SupportCard";
import { config } from "@/lib/config";
import { supportLinks } from "@/lib/support";
import { supportCardMoment } from "@/lib/supportPrompt";
import { countUnplaced, listSpots } from "@/lib/spots";
import { EventTheme } from "@/components/EventTheme";
import { Badge, buttonClass } from "@/components/ui";
import { DateStamp } from "@/components/admin/DateStamp";
import { acceptingUploads, toAdminEvent } from "@/lib/events";
import { getLocale, getT } from "@/lib/i18n/server";
import { eventUsedBytes } from "@/lib/eventStorage";
import { getStats } from "@/lib/stats";
import { souvenirState } from "@/lib/souvenir/page";
import { eventUrl } from "@/lib/urls";
import { requireEventAdminPage } from "@/lib/auth/guard";
import { gamesState } from "@/lib/games";
import { faceStatus } from "@/lib/faces";

const TABS = ["photos", "guestbook", "games", "stats", "souvenir", "share", "page", "settings"] as const;
type Tab = (typeof TABS)[number];

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> };

export default async function EventPage({ params, searchParams }: Props) {
  const [{ id }, { tab: rawTab }] = await Promise.all([params, searchParams]);
  const { admin, event: row } = await requireEventAdminPage(id);

  const [t, locale] = await Promise.all([getT(), getLocale()]);
  const event = toAdminEvent(row);
  const messageCount = countMessages(event.id);
  // The guestbook tab shows once the hosts turn it on, and stays while messages remain.
  const tabs = TABS.filter((key) => key !== "guestbook" || event.guestbookEnabled || messageCount > 0);
  const tab: Tab = tabs.includes(rawTab as Tab) ? (rawTab as Tab) : "photos";
  const url = await eventUrl(event.slug);
  // Each tab computes what it shows; the badge only needs the pending count.
  const pending = countPending(event.id);
  const spots = tab === "photos" || tab === "stats" || tab === "share" || tab === "games" ? listSpots(event.id) : [];
  // The "No place" line of the photo filter, once the event has places.
  const unplaced = spots.length > 0 && tab === "photos" ? countUnplaced(event.id) : 0;
  const support = tab === "share" ? supportLinks(config.support) : [];
  // Counted only when the card could show at all: an owner, support links on, an event over.
  const supportMoment =
    tab === "share" && support.length > 0 && admin.role === "owner" && event.endedAt !== null
      ? supportCardMoment({ enabled: true, role: admin.role, demo: config.demo.enabled }, "eventEnded", {
          events: [{ ended: true, visiblePhotos: countVisiblePhotos(event.id) }],
          // This event's and every other one's: no card while any photo waits for approval.
          pending: pending > 0 ? pending : countPendingInScope(admin.scope),
        })
      : null;

  // The programme, for the filters and the book: id and name are all they need.
  const momentOptions = event.moments.map(({ id, label }) => ({ id, label }));
  const open = acceptingUploads(event);

  return (
    <EventTheme color={event.accentColor}>
      <PageHeader
        identity={
          // The event's camera body: its color, its shutter. The one place the page shows whose event this is before reading.
          <span aria-hidden className="mt-1 hidden size-14 shrink-0 place-items-center rounded-2xl bg-accent ring-1 ring-line ring-inset sm:grid">
            <span className="size-7 rounded-full border-[3px] border-accent-ink/80" />
          </span>
        }
        context={
          <>
            {event.eventDate && <DateStamp date={event.eventDate} />}
            <Badge tone={open ? "ok" : "neutral"}>{open ? t("admin.open") : t("admin.closed")}</Badge>
          </>
        }
        title={event.name}
        actions={
          <a href={url} target="_blank" rel="noreferrer" className={buttonClass("secondary", "md", "max-w-full")}>
            <ExternalLink className="size-4 shrink-0" aria-hidden />
            <span className="truncate">/e/{event.slug}</span>
          </a>
        }
      />

      <EventTabs
        label={t("admin.eventSections")}
        current={tab}
        tabs={tabs.map((key) => ({ key, label: t(`admin.tabs.${key}`), badge: key === "photos" ? pending : undefined, badgeLabel: key === "photos" ? t("admin.eventTabs.pending", { n: pending }) : undefined }))}
      />

      {tab === "photos" && <ModerationPanel eventId={event.id} pendingCount={pending} challenges={event.challenges} spots={spots} unplaced={unplaced} moments={momentOptions} />}
      {tab === "guestbook" && <GuestbookPanel eventId={event.id} locale={locale} moments={momentOptions} />}
      {tab === "games" && <GamesPanel eventId={event.id} initial={gamesState(row)} hasPlaces={spots.length > 0} />}
      {tab === "stats" && <StatsPanel eventId={event.id} maxStorageMb={event.maxStorageMb} stats={getStats(event.id)} locale={locale} challenges={event.challenges} moments={momentOptions} spots={spots} hearts={event.sharedAlbum !== "off" && event.guestReactions} />}
      {tab === "souvenir" && <SouvenirPanel eventId={event.id} baseUrl={url.slice(0, url.indexOf("/e/"))} initial={souvenirState(row, { admin: admin.scope })} />}
      {tab === "share" && (
        <SharePanel event={event} url={url} locale={locale} purgeAt={purgeDate(event)} favoriteCount={countFavorites(event.id)} spots={spots} owner={admin.role === "owner"}
          // Framed photos: the ZIP may hold them framed or as sent (once the frame is off, for those already taken).
          framed={event.frame !== "none" || hasUnframedPhotos(event.id)}
          // Read with the tab, not fetched by its cards once loaded.
          shares={listShareLinks(event.id).map(toShareDto)}
          uploadLinks={photographerLinks(event.id)}
          cloud={{ configured: activeDestination() !== null, exports: listExports(event.id).map(toCloudExportDto) }}
          library={admin.role === "owner" && !config.demo.enabled ? listTargets(row) : null}
          moments={momentOptions}
          books={listBooks(event.id).map(toPhotoBookDto)}
          hasSouvenir={souvenirPhotosForPage(event.id).length > 0}
          hasMessages={messageCount > 0}
        />
      )}
      {tab === "page" && <GuestPagePanel event={event} />}
      {/* The event is over and went well: last on the Share tab, so nothing moves when it appears (lib/supportPrompt.ts). */}
      {supportMoment && <SupportCard links={support} moment={supportMoment} className="mt-4" />}
      {tab === "settings" && (
        <div className="grid gap-x-10 md:grid-cols-[11rem_minmax(0,1fr)]">
          <SettingsOutline
            sections={[
              { id: "details", label: t("admin.form.sections.details") },
              { id: "access", label: t("admin.form.sections.access") },
              { id: "uploads", label: t("admin.form.sections.uploads") },
              { id: "look", label: t("admin.look.title") },
              { id: "guests", label: t("admin.form.sections.guests") },
              { id: "challenges", label: t("admin.challenges.title") },
              { id: "guestbook", label: t("guestbook.title") },
              { id: "after", label: t("admin.form.sectionAfter") },
              { id: "moments", label: t("admin.moments.title") },
              // Only where the instance allows it (FACE_SEARCH): elsewhere it would be a setting that does nothing.
              ...(config.faceSearch.enabled ? [{ id: "faces", label: t("faces.admin.title") }] : []),
              ...(admin.role === "owner"
                ? [
                    { id: "duplicate", label: t("admin.duplicate.title") },
                    { id: "danger", label: t("admin.form.dangerZone"), danger: true },
                  ]
                : []),
            ]}
          />
          {/* A readable width for the form on a wide screen, as the settings pages. */}
          <div className="min-w-0 max-w-5xl">
            <EventForm event={event} usedBytes={eventUsedBytes(event.id)} />
            <SettingsSection id="moments" title={t("admin.moments.title")} description={t("admin.moments.sectionHint")}>
              <MomentsEditor eventId={event.id} eventDate={event.eventDate} initial={momentsStateFor(row)} />
            </SettingsSection>
            {config.faceSearch.enabled && (
            <SettingsSection id="faces" title={t("faces.admin.title")} description={t("faces.admin.description")}>
              <FaceSearchSettings eventId={event.id} eventName={event.name} initial={faceStatus(row)} />
            </SettingsSection>
            )}
            {admin.role === "owner" && (
              <>
                <SettingsSection id="duplicate" title={t("admin.duplicate.title")} description={t("admin.duplicate.sectionHint")}>
                  <DuplicateEvent eventId={event.id} name={event.name} />
                </SettingsSection>
                <SettingsSection id="danger" title={t("admin.form.dangerZone")} description={t("admin.form.dangerHint")} danger>
                  <DeleteEvent eventId={event.id} name={event.name} />
                </SettingsSection>
              </>
            )}
          </div>
        </div>
      )}
    </EventTheme>
  );
}
