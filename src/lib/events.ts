import "server-only";
import bcrypt from "bcryptjs";
import { and, asc, count, desc, eq, gt, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { accountEvents, events, photos, type EventRow } from "@/lib/db/schema";
import { config } from "@/lib/config";
import { usedBytesByEvent, usedBytesOfRow } from "@/lib/eventStorage";
import { eventSlug, newId } from "@/lib/security/ids";
import { deleteEventFiles, readLogo, writeLogo } from "@/lib/storage/files";
import type { EventInput } from "@/lib/validation";
import { albumShared, captionsOpen, faceSearchOpen, guestDeletionOpen, guestNameRequired, reactionsOpen, type AdminScope } from "@/lib/policy";
import { dropFacesDb, forgetEvent, storedEventIds } from "@/lib/faces/store";
import { parseQrStyle, type QrStyle } from "@/lib/qr/style";
import { readChallenges, type Challenge } from "@/lib/challenges";
import { readWallStyle, type WallStyle } from "@/lib/wall";
import { copySpots } from "@/lib/spots";
import { guestGames } from "@/lib/games";
import { readGames, type GamesSettings } from "@/lib/games/rules";
import { nudityAvailable } from "@/lib/moderation/nudity";
import { readAutoModeration, type AutoModeration } from "@/lib/moderation/settings";
import { readGuestPage, type GuestPageStyle } from "@/lib/guestPage/style";
import { copyPageImages } from "@/lib/guestPage/images";
import { eventMomentRanges } from "@/lib/eventMoments";
import { readMoments, type Moment, type MomentRange } from "@/lib/moments";

/** What the guest page may know about an event: no hash, no internal settings. */
export interface PublicEvent {
  id: string;
  slug: string;
  name: string;
  description: string;
  eventDate: string | null;
  accentColor: string;
  locked: boolean;
  captureMode: EventRow["captureMode"];
  askGuestName: boolean;
  /** Guests can't send anything before giving a name: the page asks it without a way to skip. */
  requireGuestName: boolean;
  moderation: EventRow["moderation"];
  maxPhotosPerGuest: number;
  logoVersion: number | null;
  defaultLocale: EventRow["defaultLocale"];
  collectGuestEmails: boolean;
  challenges: Challenge[];
  guestbookEnabled: boolean;
  guestbookVoice: boolean;
  captureFilters: boolean;
  /** The live camera opens in the page on arrival (camera modes only; see CaptureHost). */
  liveCamera: boolean;
  frame: EventRow["frame"];
  sharedAlbum: EventRow["sharedAlbum"];
  /** The setting applied now: with `after`, false until the event has ended. */
  albumShared: boolean;
  /** Guests can put hearts on photos now (the album is shared and the hosts allow it). */
  reactions: boolean;
  /** Guests can write captions on their photos, and read the visible ones. */
  captions: boolean;
  /** Guests can delete the photos and videos they sent (the hosts allow it). */
  deletion: boolean;
  /** Null when the event takes photos only. */
  videos: { maxSeconds: number; maxBytes: number } | null;
  /** The hosts' programme, as instants; empty until they write one (no moment filter then). */
  moments: MomentRange[];
  /** The live games guests can see: the page loads its games card only when one is on. */
  games: { bingo: boolean; leaderboard: boolean; vote: boolean };
  /**
   * "Find my photos" is open to guests now, with how many days after the event
   * the prints are kept (for the consent text); null when it isn't.
   */
  faceSearch: { keepDays: number } | null;
}

export function toPublicEvent(event: EventRow): PublicEvent {
  return {
    id: event.id,
    slug: event.slug,
    name: event.name,
    description: event.description,
    eventDate: event.eventDate,
    accentColor: event.accentColor,
    locked: event.accessCodeHash !== null,
    captureMode: event.captureMode,
    askGuestName: event.askGuestName,
    requireGuestName: guestNameRequired(event),
    moderation: event.moderation,
    maxPhotosPerGuest: event.maxPhotosPerGuest,
    logoVersion: event.logoVersion,
    defaultLocale: event.defaultLocale,
    collectGuestEmails: event.collectGuestEmails,
    challenges: readChallenges(event.challenges),
    guestbookEnabled: event.guestbookEnabled,
    guestbookVoice: event.guestbookVoice,
    captureFilters: event.captureFilters,
    liveCamera: event.liveCamera,
    frame: event.frame,
    sharedAlbum: event.sharedAlbum,
    albumShared: albumShared(event),
    reactions: reactionsOpen(event),
    captions: captionsOpen(event),
    deletion: guestDeletionOpen(event),
    videos: event.allowVideos ? { maxSeconds: config.maxVideoSeconds, maxBytes: config.maxVideoBytes } : null,
    moments: eventMomentRanges(event),
    games: guestGames(event),
    faceSearch: faceSearchOpen(event, config.faceSearch) ? { keepDays: config.faceSearch.keepDays } : null,
  };
}

export type AdminEvent = Omit<EventRow, "accessCodeHash" | "qrStyle" | "challenges" | "wallStyle" | "autoModeration" | "guestPage" | "moments" | "games"> & {
  autoModeration: AutoModeration;
  /** Whether this server can run the nudity check (see lib/moderation/nudity.ts). */
  nudityCheck: boolean;
  moments: Moment[];
  /** The programme as instants, in the event's zone (see lib/moments.ts). */
  momentRanges: MomentRange[];
  hasAccessCode: boolean;
  qrStyle: QrStyle;
  challenges: Challenge[];
  wallStyle: WallStyle;
  guestPage: GuestPageStyle;
  games: GamesSettings;
  /** The server's limit, for the form to say what "short" means. */
  videoMaxSeconds: number;
};

export function toAdminEvent({ accessCodeHash, qrStyle, challenges, wallStyle, autoModeration, guestPage, moments, games, ...event }: EventRow): AdminEvent {
  return {
    ...event,
    games: readGames(games),
    autoModeration: readAutoModeration(autoModeration),
    nudityCheck: nudityAvailable(),
    wallStyle: readWallStyle(wallStyle),
    guestPage: readGuestPage(guestPage),
    hasAccessCode: accessCodeHash !== null,
    qrStyle: parseQrStyle(qrStyle ? JSON.parse(qrStyle) : null),
    challenges: readChallenges(challenges),
    videoMaxSeconds: config.maxVideoSeconds,
    moments: readMoments(moments),
    momentRanges: eventMomentRanges({ moments, timeZone: event.timeZone }),
  };
}

export function eventQrStyle(event: EventRow): QrStyle {
  return parseQrStyle(event.qrStyle ? JSON.parse(event.qrStyle) : null);
}

export function setLogoVersion(id: string, version: number | null): EventRow | undefined {
  return getDb().update(events).set({ logoVersion: version }).where(eq(events.id, id)).returning().get();
}

export function getEventBySlug(slug: string): EventRow | undefined {
  return getDb().select().from(events).where(eq(events.slug, slug)).get();
}

export function getEventById(id: string): EventRow | undefined {
  return getDb().select().from(events).where(eq(events.id, id)).get();
}

export interface EventSummary extends AdminEvent {
  photoCount: number;
  pendingCount: number;
  bytes: number;
  acceptingUploads: boolean;
}

/** Guests can send photos now: uploads are on and their closing time, if any, hasn't passed. */
export function acceptingUploads(event: { uploadsOpen: boolean; uploadsCloseAt: number | null }, now = Date.now()): boolean {
  return event.uploadsOpen && (event.uploadsCloseAt === null || event.uploadsCloseAt > now);
}

export interface EventPage {
  events: EventSummary[];
  total: number;
  page: number;
  pageCount: number;
}

export const EVENTS_PER_PAGE = 20;

export type EventSort = "storage";

function scopeFilter(scope: AdminScope, q?: string): SQL | undefined {
  const search = q?.trim();
  return and(
    scope.all ? undefined : inArray(events.id, [...scope.eventIds]),
    // LIKE with its own wildcards escaped: a search for "50%" means those characters.
    search ? sql`${events.name} like ${`%${search.replace(/[\\%_]/g, "\\$&")}%`} escape '\\'` : undefined,
  );
}

/**
 * Photo counts for the given events only: aggregating the whole photos table
 * to show twenty rows is what made the list slow once albums grew.
 */
function summarize(rows: EventRow[]): EventSummary[] {
  if (rows.length === 0) return [];
  const stats = new Map(
    getDb()
      .select({
        eventId: photos.eventId,
        photoCount: count(),
        pendingCount: sql<number>`coalesce(sum(case when ${photos.status} = 'pending' then 1 else 0 end), 0)`,
      })
      .from(photos)
      .where(inArray(photos.eventId, rows.map((r) => r.id)))
      .groupBy(photos.eventId)
      .all()
      .map((s) => [s.eventId, s]),
  );
  const used = usedBytesByEvent(rows.map((r) => r.id));
  const now = Date.now();
  return rows.map((event) => {
    const s = stats.get(event.id);
    return {
      ...toAdminEvent(event),
      photoCount: s?.photoCount ?? 0,
      pendingCount: s?.pendingCount ?? 0,
      bytes: used.get(event.id) ?? 0,
      acceptingUploads: acceptingUploads(event, now),
    };
  });
}

/** One page of the events `scope` may see, newest first or by what they store (most first), optionally filtered by name. */
export function pageEvents(scope: AdminScope, { page = 1, perPage = EVENTS_PER_PAGE, q, sort }: { page?: number; perPage?: number; q?: string; sort?: EventSort } = {}): EventPage {
  if (!scope.all && scope.eventIds.length === 0) return { events: [], total: 0, page: 1, pageCount: 1 };
  const where = scopeFilter(scope, q);
  const total = getDb().select({ n: count() }).from(events).where(where).get()?.n ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / perPage));
  // A page past the end (events deleted since the link was made) shows the last one.
  const current = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  const rows = getDb()
    .select()
    .from(events)
    .where(where)
    .orderBy(...(sort === "storage" ? [desc(usedBytesOfRow)] : []), desc(events.createdAt), asc(events.id))
    .limit(perPage)
    .offset((current - 1) * perPage)
    .all();
  return { events: summarize(rows), total, page: current, pageCount };
}

export interface AttentionItem {
  id: string;
  name: string;
  accentColor: string;
  /** Photos waiting for approval. */
  pending: number;
  /** When uploads close, if that's within the next 24 hours. */
  closesAt: number | null;
  /** The event date is today (local time, `TZ`). */
  today: boolean;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Today's date as stored in `eventDate` (local time, `TZ`). */
export function localDate(now = Date.now()): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * What a host should look at first: events with photos to approve (most first),
 * then events whose uploads close within a day, then events happening today.
 * Ended events don't need anything.
 */
export function needsAttention(scope: AdminScope, limit = 5): AttentionItem[] {
  if (!scope.all && scope.eventIds.length === 0) return [];
  const db = getDb();
  const now = Date.now();
  const today = localDate(now);
  const pending = new Map(
    db
      .select({ eventId: photos.eventId, n: count() })
      .from(photos)
      .where(and(eq(photos.status, "pending"), scope.all ? undefined : inArray(photos.eventId, [...scope.eventIds])))
      .groupBy(photos.eventId)
      .all()
      .map((r) => [r.eventId, r.n]),
  );
  const rows = db
    .select({ id: events.id, name: events.name, accentColor: events.accentColor, uploadsOpen: events.uploadsOpen, uploadsCloseAt: events.uploadsCloseAt, eventDate: events.eventDate })
    .from(events)
    .where(
      and(
        scopeFilter(scope),
        isNull(events.endedAt),
        or(
          pending.size > 0 ? inArray(events.id, [...pending.keys()]) : undefined,
          and(eq(events.uploadsOpen, true), gt(events.uploadsCloseAt, now), lte(events.uploadsCloseAt, now + 24 * 60 * 60 * 1000)),
          eq(events.eventDate, today),
        ),
      ),
    )
    .all();
  return rows
    .map((r) => ({
      id: r.id,
      name: r.name,
      accentColor: r.accentColor,
      pending: pending.get(r.id) ?? 0,
      closesAt: r.uploadsOpen && r.uploadsCloseAt !== null && r.uploadsCloseAt > now && r.uploadsCloseAt <= now + 24 * 60 * 60 * 1000 ? r.uploadsCloseAt : null,
      today: r.eventDate === today,
    }))
    .sort((a, b) => b.pending - a.pending || (a.closesAt ?? Infinity) - (b.closesAt ?? Infinity) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/** Every event `scope` may see, with its counts: for scripts and the API without paging. */
export function listEvents(scope: AdminScope): EventSummary[] {
  if (!scope.all && scope.eventIds.length === 0) return [];
  return summarize(getDb().select().from(events).where(scopeFilter(scope)).orderBy(desc(events.createdAt), asc(events.id)).all());
}

/** Names only, for pickers: no photo counts to compute. */
export function listEventNames(scope: AdminScope): { id: string; name: string }[] {
  if (!scope.all && scope.eventIds.length === 0) return [];
  return getDb().select({ id: events.id, name: events.name }).from(events).where(scopeFilter(scope)).orderBy(desc(events.createdAt)).all();
}

function hashCode(code: string | null | undefined): string | null | undefined {
  if (code === undefined) return undefined;
  return code === null ? null : bcrypt.hashSync(code, 10);
}

export function createEvent(input: Partial<EventInput> & { name: string }): EventRow {
  const { accessCode, ...rest } = input;
  return getDb()
    .insert(events)
    .values({
      captureMode: config.defaultCaptureMode,
      ...rest,
      id: newId(),
      slug: eventSlug(input.name),
      accessCodeHash: hashCode(accessCode) ?? null,
    })
    .returning()
    .get();
}

export function updateEvent(id: string, input: Partial<EventInput>): EventRow | undefined {
  const { accessCode, guestPage, ...rest } = input;
  const accessCodeHash = hashCode(accessCode);
  const patch: Partial<EventRow> = accessCodeHash === undefined ? rest : { ...rest, accessCodeHash };
  if (guestPage !== undefined) {
    // The pictures are the upload route's: a request never sets or clears them here.
    const stored = readGuestPage(getDb().select({ guestPage: events.guestPage }).from(events).where(eq(events.id, id)).get()?.guestPage);
    patch.guestPage = JSON.stringify({ ...readGuestPage(guestPage), image: stored.image, card: stored.card });
  }
  if (patch.uploadsOpen !== undefined || patch.uploadsCloseAt !== undefined) {
    // Uploads open again (turned back on, or the closing time moved later): the
    // event isn't over any more, and its end runs again when it really comes,
    // its closing time passing or (remembered by `reopenedAt`) uploads turned off.
    const current = getEventById(id);
    if (current && current.endedAt !== null && acceptingUploads({ ...current, ...patch })) {
      patch.endedAt = null;
      patch.reopenedAt = Date.now();
    }
  }
  if (Object.keys(patch).length === 0) return getEventById(id);
  return getDb().update(events).set(patch).where(eq(events.id, id)).returning().get();
}

/** New slug = new QR code: the old one stops working, e.g. after it leaked on social media. */
export function rotateSlug(id: string): EventRow | undefined {
  const event = getEventById(id);
  if (!event) return undefined;
  return getDb().update(events).set({ slug: eventSlug(event.name) }).where(eq(events.id, id)).returning().get();
}

export async function deleteEvent(id: string): Promise<boolean> {
  const deleted = getDb().delete(events).where(eq(events.id, id)).returning({ id: events.id }).get();
  // Its face prints at once, not at the next scheduler pass.
  forgetEvent(id);
  if (deleted && storedEventIds().length === 0) dropFacesDb();
  if (deleted) await deleteEventFiles(id);
  return Boolean(deleted);
}

export function checkAccessCode(event: EventRow, code: string): Promise<boolean> {
  return event.accessCodeHash ? bcrypt.compare(code, event.accessCodeHash) : Promise.resolve(true);
}

/**
 * A new event with the same settings, look, custom guest page (its pictures
 * included), QR style, logo, challenges and organizers, and none of the photos, guests or links. Its own slug, so the
 * old QR code keeps pointing at the old event; uploads open, no closing time.
 */
export async function duplicateEvent(source: EventRow, name: string): Promise<EventRow> {
  const { id: _id, slug: _slug, createdAt: _createdAt, endedAt: _endedAt, reopenedAt: _reopenedAt, uploadsCloseAt: _close, logoVersion, souvenirGeneratedAt: _generated, souvenirPublishedAt: _published, ...settings } = source;
  const copy = getDb().transaction(() => {
    const row = getDb()
      .insert(events)
      // No booth key: the old booth link must not open the copy. No face search: the
      // hosts turn it on again, acknowledging their duties for this event too.
      .values({ ...settings, id: newId(), slug: eventSlug(name), name, uploadsOpen: true, uploadsCloseAt: null, endedAt: null, reopenedAt: null, logoVersion: null, boothKey: null, faceSearch: false })
      .returning()
      .get();
    const organizers = getDb().select({ accountId: accountEvents.accountId }).from(accountEvents).where(eq(accountEvents.eventId, source.id)).all();
    if (organizers.length) getDb().insert(accountEvents).values(organizers.map((o) => ({ accountId: o.accountId, eventId: row.id }))).run();
    copySpots(source.id, row.id);
    return row;
  });
  // The custom page's settings came with the row; its pictures are files of their own.
  if (copy.guestPage) await copyPageImages(source.id, copy.id, readGuestPage(copy.guestPage));
  if (logoVersion) {
    const logo = await readLogo(source.id);
    if (logo) {
      await writeLogo(copy.id, logo);
      return setLogoVersion(copy.id, Date.now())!;
    }
  }
  return copy;
}
