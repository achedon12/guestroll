import "server-only";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { config } from "@/lib/config";
import { contactToken, listGuestContacts, souvenirMailKey, uniqueRecipients } from "@/lib/contacts";
import { open } from "@/lib/crypto/secretBox";
import { getDb } from "@/lib/db/client";
import { events, outbox, photoReactions, photos, shareLinks, souvenirPhotos, type EventRow, type PhotoRow, type ShareLinkRow, type SouvenirPhotoRow } from "@/lib/db/schema";
import { mailMessages } from "@/lib/mail/messages";
import { dropPendingMailsWithLink, enqueueMail } from "@/lib/mail/outbox";
import { souvenirMail } from "@/lib/mail/templates";
import { eventBlurThreshold } from "@/lib/photos";
import { createShareLink, generateSharePassword, isShareActive } from "@/lib/shares";
import { notify } from "@/lib/webhooks/queue";
import type { PublishInput, SouvenirSettingsInput } from "./input";
import { mergeWithPins, selectSouvenir, SOUVENIR_SIZE, souvenirSize, type Candidate } from "./select";

const DAY = 86_400_000;

/** The kind of the thank-you emails in the outbox: the delivery report counts them. */
export const SOUVENIR_MAIL_KIND = "souvenir";

const hearts = sql<number>`(select count(*) from ${photoReactions} where ${photoReactions.photoId} = ${photos.id})`;

/** The event's visible photos, with what the selection weighs (see lib/souvenir/select.ts). */
export function souvenirCandidates(eventId: string): Candidate[] {
  return getDb()
    .select({
      id: photos.id,
      guestId: photos.guestId,
      spotId: photos.spotId,
      createdAt: photos.createdAt,
      status: photos.status,
      favorite: photos.favorite,
      sharpness: photos.sharpness,
      duplicateOf: photos.duplicateOf,
      mediaType: photos.mediaType,
      hearts,
    })
    .from(photos)
    .where(and(eq(photos.eventId, eventId), eq(photos.status, "visible")))
    .all()
    .map(({ mediaType, ...c }) => ({ ...c, hearts: Number(c.hearts), video: mediaType !== null }));
}

const inAlbum = (eventId: string) => and(eq(souvenirPhotos.eventId, eventId), ne(souvenirPhotos.source, "removed"));

/** The album's rows in order, the removed ones aside. */
function albumRows(eventId: string): SouvenirPhotoRow[] {
  return getDb().select().from(souvenirPhotos).where(inAlbum(eventId)).orderBy(asc(souvenirPhotos.position), asc(souvenirPhotos.photoId)).all();
}

/** Positions 0, 1, 2… in the given order. Inside the caller's transaction. */
function renumber(eventId: string, ids: readonly string[]): void {
  const db = getDb();
  ids.forEach((photoId, position) => {
    db.update(souvenirPhotos).set({ position }).where(and(eq(souvenirPhotos.eventId, eventId), eq(souvenirPhotos.photoId, photoId))).run();
  });
}

/**
 * Computes the selection again: the pinned photos stay where they are, the
 * removed ones stay out, the rest is proposed afresh (see `selectSouvenir`).
 * Returns how many photos the album holds.
 */
export function generateSouvenir(event: EventRow, now = Date.now()): number {
  const db = getDb();
  return db.transaction(() => {
    const existing = db.select().from(souvenirPhotos).where(eq(souvenirPhotos.eventId, event.id)).all();
    const pinned = existing.filter((r) => r.source !== "removed" && r.pinned);
    const exclude = new Set(existing.filter((r) => r.pinned || r.source === "removed").map((r) => r.photoId));
    const proposal = selectSouvenir(souvenirCandidates(event.id), {
      size: Math.max(0, souvenirSize(event.souvenirSize) - pinned.length),
      blurryBelow: eventBlurThreshold(event.id),
      videos: event.souvenirVideos,
      exclude,
    });
    const order = mergeWithPins(
      proposal,
      pinned.map((r) => ({ id: r.photoId, position: r.position })),
    );
    const kept = new Map(pinned.map((r) => [r.photoId, r]));
    db.delete(souvenirPhotos).where(inAlbum(event.id)).run();
    if (order.length > 0) {
      db.insert(souvenirPhotos)
        .values(order.map((photoId, position) => ({ eventId: event.id, photoId, position, pinned: kept.has(photoId), source: kept.get(photoId)?.source ?? "auto", createdAt: kept.get(photoId)?.createdAt ?? now })))
        .run();
    }
    db.update(events).set({ souvenirGeneratedAt: now }).where(eq(events.id, event.id)).run();
    return order.length;
  });
}

/**
 * The hosts add photos (visible ones of this event only), at the end, pinned:
 * computing the selection again keeps them. A photo they had removed comes
 * back. Returns how many were added.
 */
export function addToSouvenir(eventId: string, photoIds: readonly string[]): number {
  if (photoIds.length === 0) return 0;
  const db = getDb();
  return db.transaction(() => {
    const valid = db
      .select({ id: photos.id })
      .from(photos)
      .where(and(eq(photos.eventId, eventId), inArray(photos.id, [...new Set(photoIds)]), eq(photos.status, "visible")))
      .all()
      .map((p) => p.id);
    const already = new Set(albumRows(eventId).map((r) => r.photoId));
    let position = already.size;
    let added = 0;
    for (const photoId of photoIds) {
      // Never past the largest album: the souvenir page shows it in one page, no paging.
      if (already.size >= SOUVENIR_SIZE.max) break;
      if (!valid.includes(photoId) || already.has(photoId)) continue;
      already.add(photoId);
      db.insert(souvenirPhotos)
        .values({ eventId, photoId, position: position++, pinned: true, source: "host", createdAt: Date.now() })
        .onConflictDoUpdate({ target: [souvenirPhotos.eventId, souvenirPhotos.photoId], set: { position: sql`excluded.position`, pinned: true, source: "host" } })
        .run();
      added++;
    }
    return added;
  });
}

/** Takes a photo out, for good: computing the selection again won't bring it back. */
export function removeFromSouvenir(eventId: string, photoId: string): boolean {
  const db = getDb();
  return db.transaction(() => {
    const changed = db
      .update(souvenirPhotos)
      .set({ source: "removed", pinned: false, position: -1 })
      .where(and(inAlbum(eventId), eq(souvenirPhotos.photoId, photoId)))
      .run().changes;
    if (changed) renumber(eventId, albumRows(eventId).map((r) => r.photoId));
    return changed > 0;
  });
}

export function pinSouvenirPhoto(eventId: string, photoId: string, pinned: boolean): boolean {
  return getDb().update(souvenirPhotos).set({ pinned }).where(and(inAlbum(eventId), eq(souvenirPhotos.photoId, photoId))).run().changes > 0;
}

/** Moves a photo to `to` (0 first, clamped): a photo the hosts placed is pinned there. */
export function moveSouvenirPhoto(eventId: string, photoId: string, to: number): boolean {
  const db = getDb();
  return db.transaction(() => {
    const ids = albumRows(eventId).map((r) => r.photoId);
    const from = ids.indexOf(photoId);
    if (from < 0) return false;
    ids.splice(from, 1);
    ids.splice(Math.min(Math.max(Math.trunc(to), 0), ids.length), 0, photoId);
    renumber(eventId, ids);
    db.update(souvenirPhotos).set({ pinned: true }).where(and(eq(souvenirPhotos.eventId, eventId), eq(souvenirPhotos.photoId, photoId))).run();
    return true;
  });
}

/** The album as the hosts edit it: every photo in it, hidden or pending ones too (they're flagged, and left out of the page). */
export function souvenirSelection(eventId: string): { photo: PhotoRow; pinned: boolean; source: "auto" | "host" }[] {
  return getDb()
    .select({ photo: photos, pinned: souvenirPhotos.pinned, source: souvenirPhotos.source })
    .from(souvenirPhotos)
    .innerJoin(photos, eq(photos.id, souvenirPhotos.photoId))
    .where(inAlbum(eventId))
    .orderBy(asc(souvenirPhotos.position), asc(souvenirPhotos.photoId))
    .all()
    .map((r) => ({ photo: r.photo, pinned: r.pinned, source: r.source as "auto" | "host" }));
}

/** What the souvenir page shows: the album's visible photos, in its order. Never a pending or hidden one. */
export function souvenirPhotosForPage(eventId: string): PhotoRow[] {
  return getDb()
    .select({ photo: photos })
    .from(souvenirPhotos)
    .innerJoin(photos, eq(photos.id, souvenirPhotos.photoId))
    .where(and(inAlbum(eventId), eq(photos.status, "visible")))
    .orderBy(asc(souvenirPhotos.position), asc(souvenirPhotos.photoId))
    .all()
    .map((r) => r.photo);
}

/** Whether the photo is in the event's album (for `canViewPhoto`, see `PolicyPhoto.inSouvenir`). */
export function isInSouvenir(eventId: string, photoId: string): boolean {
  return getDb().select({ id: souvenirPhotos.photoId }).from(souvenirPhotos).where(and(inAlbum(eventId), eq(souvenirPhotos.photoId, photoId))).get() !== undefined;
}

/** The souvenir album's link guests use now: the latest one still active. */
export function activeSouvenirLink(eventId: string, now = Date.now()): ShareLinkRow | undefined {
  return getDb()
    .select()
    .from(shareLinks)
    .where(and(eq(shareLinks.eventId, eventId), eq(shareLinks.souvenir, true), isNull(shareLinks.revokedAt)))
    .orderBy(sql`${shareLinks.createdAt} desc`)
    .all()
    .find((s) => isShareActive(s, now));
}

/** The link's password, for the hosts: null when it can't be read (a backup restored with another secret). */
export function souvenirPassword(share: ShareLinkRow): string | null {
  return share.passwordSealed ? open(share.passwordSealed) : null;
}

export interface SouvenirDelivery {
  /** Addresses guests left (one per address, however many phones). */
  contacts: number;
  /** Of those, the ones no thank-you email was queued for yet. */
  waiting: number;
  pending: number;
  sent: number;
  failed: number;
}

/** How the thank-you emails went, in numbers only: the hosts never see the guests' addresses. */
export function souvenirDelivery(eventId: string): SouvenirDelivery {
  const queued = getDb()
    .select({ key: outbox.dedupeKey, status: outbox.status })
    .from(outbox)
    .where(and(eq(outbox.eventId, eventId), eq(outbox.kind, SOUVENIR_MAIL_KIND)))
    .all();
  const done = new Set(queued.map((q) => q.key));
  const contacts = uniqueRecipients(listGuestContacts(eventId));
  const n = (status: string) => queued.filter((q) => q.status === status).length;
  return { contacts: contacts.length, waiting: contacts.filter((c) => !done.has(souvenirMailKey(eventId, c.email))).length, pending: n("pending"), sent: n("sent"), failed: n("failed") };
}

export interface PublishResult {
  /** This call published it: the webhook went out, the event says so from now on. */
  publishedNow: boolean;
  share: ShareLinkRow;
  /** The link's password, null when it can't be read back. */
  password: string | null;
  /** Thank-you emails queued by this call. */
  queued: number;
  photos: number;
}

/**
 * Publishes the album: its link (created once, a new one only after the last
 * was revoked or expired), then the thank-you email to every guest who left
 * an address and hasn't had it yet (`sendEmails`), the dedupe key making sure
 * no address ever gets two. Safe to call again: it then only emails the guests
 * who left their address since. With a new link (the last one revoked or
 * expired) and `resendNewLink`, the guests who had the old one get the new
 * one, once per link. "empty" when the album shows no photo.
 */
export function publishSouvenir(event: EventRow, input: PublishInput, base: string, now = Date.now()): PublishResult | "empty" {
  if (event.souvenirGeneratedAt === null && albumRows(event.id).length === 0) generateSouvenir(event, now);
  const count = souvenirPhotosForPage(event.id).length;
  if (count === 0) return "empty";

  let share = activeSouvenirLink(event.id, now);
  const newLink = !share;
  let password: string | null;
  if (share) {
    password = souvenirPassword(share);
  } else {
    password = input.password ?? generateSharePassword();
    share = createShareLink({
      eventId: event.id,
      password,
      label: mailMessages[config.locale].souvenir.linkLabel,
      allowDownload: input.allowDownload,
      expiresAt: input.expiresInDays > 0 ? now + input.expiresInDays * DAY : null,
      souvenir: true,
    });
  }

  const publishedNow =
    getDb()
      .update(events)
      .set({ souvenirPublishedAt: now })
      .where(and(eq(events.id, event.id), isNull(events.souvenirPublishedAt)))
      .run().changes > 0;

  // A new link: any email still queued carries a dead one (revoking already
  // drops them; an expired link doesn't). Those go, and their guests count as
  // never emailed, so `sendEmails` gives them the live link.
  if (newLink) dropPendingMailsWithLink(event.id, { except: share.id });

  let queued = 0;
  const resend = newLink && input.resendNewLink;
  if (input.sendEmails || resend) {
    const url = `${base}/g/${share.token}`;
    const emailed = new Set(
      getDb()
        .select({ key: outbox.dedupeKey })
        .from(outbox)
        .where(and(eq(outbox.eventId, event.id), eq(outbox.kind, SOUVENIR_MAIL_KIND)))
        .all()
        .map((r) => r.key),
    );
    for (const contact of uniqueRecipients(listGuestContacts(event.id))) {
      const key = souvenirMailKey(event.id, contact.email);
      // Never emailed (or their email dropped with a dead link): only with
      // `sendEmails`. Emailed already (the old link): only with
      // `resendNewLink`, keyed to this link.
      const dedupeKey = emailed.has(key) ? (resend ? `${key}:${share.id}` : null) : input.sendEmails ? key : null;
      if (!dedupeKey) continue;
      const mail = souvenirMail({
        app: config.appName,
        locale: contact.locale,
        event: event.name,
        accent: event.accentColor,
        url,
        message: event.souvenirMessage,
        password: input.includePassword ? password : null,
        expiresAt: share.expiresAt,
        downloads: share.allowDownload,
        unsubscribeUrl: `${base}/unsubscribe/${contactToken(contact.id)}`,
      });
      if (enqueueMail({ to: contact.email, mail, kind: SOUVENIR_MAIL_KIND, eventId: event.id, dedupeKey, shareId: share.id })) queued++;
    }
  }

  if (publishedNow) {
    const m = mailMessages[config.locale].notice;
    notify(
      {
        kind: "souvenir_published",
        title: m.souvenirPublished.replace("{event}", event.name),
        message: m.souvenirBody.replace("{photos}", String(count)).replace("{recipients}", String(queued)),
        // The admin page, never the link itself: a webhook may post to a shared channel.
        url: `${base}/admin/events/${event.id}?tab=souvenir`,
        event: { id: event.id, name: event.name },
        data: { photos: count, emailed: queued },
      },
      `souvenir:${event.id}`,
    );
  }
  return { publishedNow, share, password, queued, photos: count };
}

/** At the end of the event: the album is made (unless already published), and sent with the defaults when the hosts asked for it. */
export function souvenirAtEnd(event: EventRow, base: string, now = Date.now()): { photos: number; published: boolean } {
  if (event.souvenirPublishedAt !== null) return { photos: souvenirPhotosForPage(event.id).length, published: true };
  generateSouvenir(event, now);
  const photosNow = souvenirPhotosForPage(event.id).length;
  if (!event.souvenirAutoSend || photosNow === 0) return { photos: photosNow, published: false };
  const result = publishSouvenir(
    { ...event, souvenirGeneratedAt: now },
    { password: null, includePassword: event.galleryMailIncludesPassword, allowDownload: event.galleryLinkDownload, expiresInDays: event.galleryLinkDays, sendEmails: true, resendNewLink: false },
    base,
    now,
  );
  return { photos: photosNow, published: result !== "empty" };
}

/**
 * The hosts' settings of the album. Sending it on its own needs addresses to
 * send it to: turning that on lets guests leave theirs, as the gallery email does.
 */
export function updateSouvenirSettings(eventId: string, input: SouvenirSettingsInput): EventRow | undefined {
  const patch: Partial<EventRow> = {};
  if (input.message !== undefined) patch.souvenirMessage = input.message;
  if (input.size !== undefined) patch.souvenirSize = input.size;
  if (input.videos !== undefined) patch.souvenirVideos = input.videos;
  if (input.autoSend !== undefined) patch.souvenirAutoSend = input.autoSend;
  if (input.autoSend === true) patch.collectGuestEmails = true;
  if (Object.keys(patch).length === 0) return getDb().select().from(events).where(eq(events.id, eventId)).get();
  return getDb().update(events).set(patch).where(eq(events.id, eventId)).returning().get();
}
