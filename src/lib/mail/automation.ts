import "server-only";
import { startExport } from "@/lib/cloud/export";
import { getDestination } from "@/lib/cloud/destination";
import { and, count, eq, gt, gte, isNotNull, isNull, lte, or } from "drizzle-orm";
import { config } from "@/lib/config";
import { listGuestContacts, uniqueRecipients } from "@/lib/contacts";
import { getDb } from "@/lib/db/client";
import { activity, events, outbox, photos, type EventRow } from "@/lib/db/schema";
import { formatBytes } from "@/lib/format";
import { createShareLink, generateSharePassword } from "@/lib/shares";
import { readSetting, writeSetting } from "@/lib/settings";
import { getStats } from "@/lib/stats";
import { countMessages } from "@/lib/messages";
import { souvenirAtEnd } from "@/lib/souvenir";
import { storage } from "@/lib/storage";
import { eventStorageLimit, eventUsedBytes } from "@/lib/eventStorage";
import { backgroundBaseUrl } from "@/lib/urls";
import { mailMessages } from "./messages";
import { enqueueMail } from "./outbox";
import { eventRecipients, getAlertSettings, instanceRecipients } from "./settings";
import { notify } from "@/lib/webhooks/queue";
import { webhooksFor } from "@/lib/webhooks/settings";
import { eventStorageMail, failedLoginsMail, galleryMail, pendingMail, storageMail, summaryMail } from "./templates";

const DAY = 86_400_000;
const common = () => ({ app: config.appName, locale: config.locale });

export interface EndResult {
  summaryQueued: boolean;
  galleryRecipients: number;
  shareId: string | null;
  /**
   * Set only when guests were emailed WITHOUT the password: it is hashed in the
   * database, so this answer and the admin summary are the only places it exists.
   */
  galleryPassword: string | null;
  /** The souvenir album made as the event ended: how many photos, and whether it went out on its own. */
  souvenir: { photos: number; published: boolean };
}

/**
 * Runs what the event asked for once its uploads close: the admin summary and
 * the gallery link for guests who left their email. Idempotent: the atomic
 * claim on `ended_at` makes a second call (another tick, a double click) a no-op.
 * Reopening the event clears `ended_at`: its next end runs again, with a fresh
 * summary for the hosts, and a gallery email only for guests who had none yet.
 */
export function endEvent(event: EventRow, now = Date.now()): EndResult | null {
  const claimed = getDb()
    .update(events)
    .set({ endedAt: now })
    .where(and(eq(events.id, event.id), isNull(events.endedAt)))
    .run();
  if (claimed.changes === 0) return null;
  // The album goes to the cloud on its own when the owners asked for it.
  if (getDestination()?.autoExport) startExport(event.id, "visible");

  const base = backgroundBaseUrl();
  const result: EndResult = { summaryQueued: false, galleryRecipients: 0, shareId: null, galleryPassword: null, souvenir: { photos: 0, published: false } };
  let gallery: { url: string; password: string } | undefined;

  // An event reopened after it ended ends a second time: only the guests who didn't
  // get the gallery email the first time get one now, with a link of their own.
  const recipients = event.emailGuestsGallery ? uniqueRecipients(listGuestContacts(event.id)).filter((contact) => !galleryMailed(event.id, contact.email)) : [];
  if (recipients.length > 0) {
    const password = generateSharePassword();
    const expiresAt = event.galleryLinkDays > 0 ? now + event.galleryLinkDays * DAY : null;
    const share = createShareLink({
      eventId: event.id,
      password,
      label: mailMessages[config.locale].gallery.linkLabel,
      allowDownload: event.galleryLinkDownload,
      favoritesOnly: event.galleryLinkFavorites,
      expiresAt,
    });
    result.shareId = share.id;
    if (!event.galleryMailIncludesPassword) {
      result.galleryPassword = password;
      gallery = { url: `${base}/g/${share.token}`, password };
    }
    for (const contact of recipients) {
      const mail = galleryMail({
        app: config.appName,
        locale: contact.locale,
        event: event.name,
        accent: event.accentColor,
        url: `${base}/g/${share.token}`,
        password: event.galleryMailIncludesPassword ? password : null,
        expiresAt,
        downloads: event.galleryLinkDownload,
      });
      if (enqueueMail({ to: contact.email, mail, kind: "gallery", eventId: event.id, dedupeKey: galleryKey(event.id, contact.email) })) {
        result.galleryRecipients++;
      }
    }
  }

  // The hosts' "best of": proposed for them to review, published right away if they asked for it.
  // A failure there must not cost the hosts their summary: the album can be made by hand later.
  try {
    result.souvenir = souvenirAtEnd(event, base, now);
  } catch (error) {
    console.error("[souvenir]", error);
  }

  const hosts = eventRecipients(event.id);
  // Guests were told to ask the hosts for the password: the summary carrying it
  // goes out even if the host turned summaries off.
  const summaryWanted = event.notifyAdminSummary && getAlertSettings().eventEnded;
  if (hosts.length && (summaryWanted || (gallery && result.galleryRecipients > 0))) {
    const stats = getStats(event.id);
    const mail = summaryMail({
      ...common(),
      event: event.name,
      accent: event.accentColor,
      url: `${base}/admin/events/${event.id}`,
      photos: stats.totals.photos,
      guests: stats.totals.guests,
      pending: stats.totals.pending,
      views: stats.totals.views,
      topGuests: stats.topGuests,
      galleryRecipients: result.galleryRecipients,
      gallery,
      messages: countMessages(event.id),
      souvenir: result.souvenir,
    });
    for (const to of hosts) {
      if (enqueueMail({ to, mail, kind: "summary", eventId: event.id, dedupeKey: `summary:${event.id}:${now}:${to}` })) result.summaryQueued = true;
    }
  }

  const m = mailMessages[config.locale];
  const stats = getStats(event.id);
  notify(
    {
      kind: "event_ended",
      title: m.summary.title.replace("{event}", event.name),
      message: [`${m.summary.photos}: ${stats.totals.photos}`, `${m.summary.guests}: ${stats.totals.guests}`, `${m.summary.pending}: ${stats.totals.pending}`].join("\n"),
      url: `${base}/admin/events/${event.id}`,
      event: { id: event.id, name: event.name },
      data: { photos: stats.totals.photos, guests: stats.totals.guests, pending: stats.totals.pending, galleryRecipients: result.galleryRecipients },
    },
    `ended:${event.id}:${now}`,
  );
  return result;
}

const galleryKey = (eventId: string, email: string) => `gallery:${eventId}:${email}`;

function galleryMailed(eventId: string, email: string): boolean {
  return getDb().select({ id: outbox.id }).from(outbox).where(eq(outbox.dedupeKey, galleryKey(eventId, email))).get() !== undefined;
}

/**
 * Events whose scheduled closing time passed and that weren't processed yet, and
 * events reopened after they ended whose uploads were turned off again: those
 * may have no closing time, and must not stay open-ended (retention, face prints).
 */
export function eventsToEnd(now = Date.now()): EventRow[] {
  return getDb()
    .select()
    .from(events)
    .where(
      and(
        isNull(events.endedAt),
        or(and(isNotNull(events.uploadsCloseAt), lte(events.uploadsCloseAt, now)), and(isNotNull(events.reopenedAt), eq(events.uploadsOpen, false))),
      ),
    )
    .all();
}

/**
 * Digest of photos waiting for approval (pre-moderation, or set aside by the
 * automatic checks): at most one mail per event every 30 minutes, and only
 * when the count went up since the last one.
 */
export function pendingPhotoAlerts(now = Date.now()): number {
  const byEmail = getAlertSettings().pendingPhotos;
  if (!byEmail && !webhooksFor("photos_pending").length) return 0;
  const rows = getDb()
    .select({ event: events, pending: count(photos.id) })
    .from(events)
    // Pending photos of pre-moderated events, and those the automatic moderation set aside anywhere.
    .innerJoin(photos, and(eq(photos.eventId, events.id), eq(photos.status, "pending"), or(eq(events.moderation, "pre"), eq(photos.held, true))))
    .where(isNull(events.endedAt))
    .groupBy(events.id)
    .all();
  let queued = 0;
  for (const { event, pending } of rows) {
    const key = `alert:pending:${event.id}`;
    const last = JSON.parse(readSetting(key) ?? '{"count":0,"at":0}') as { count: number; at: number };
    if (pending <= last.count || now - last.at < 30 * 60_000) continue;
    const url = `${backgroundBaseUrl()}/admin/events/${event.id}`;
    const mail = pendingMail({ ...common(), event: event.name, accent: event.accentColor, url, count: pending });
    for (const to of byEmail ? eventRecipients(event.id) : []) {
      if (enqueueMail({ to, mail, kind: "alert:pending", eventId: event.id, dedupeKey: `pending:${event.id}:${pending}:${to}` })) queued++;
    }
    queued += notify({ kind: "photos_pending", title: mail.subject, message: mail.text.split("\n")[2] ?? "", url, event: { id: event.id, name: event.name }, data: { pending } }, `pending:${event.id}:${pending}`);
    writeSetting(key, JSON.stringify({ count: pending, at: now }));
  }
  return queued;
}

/** 10+ wrong admin passwords in 15 minutes: one alert per hour at most. */
export function failedLoginAlert(now = Date.now()): boolean {
  const recipients = getAlertSettings().failedLogins ? instanceRecipients() : [];
  if (!recipients.length && !webhooksFor("failed_logins").length) return false;
  const failures =
    getDb()
      .select({ n: count() })
      .from(activity)
      .where(and(eq(activity.type, "login_failed"), gte(activity.createdAt, now - 15 * 60_000)))
      .get()?.n ?? 0;
  if (failures < 10) return false;
  const hour = Math.floor(now / 3_600_000);
  const mail = failedLoginsMail({ ...common(), url: `${backgroundBaseUrl()}/admin`, count: failures });
  const mailed = recipients.map((to) => enqueueMail({ to, mail, kind: "alert:logins", dedupeKey: `logins:${hour}:${to}` })).some(Boolean);
  const hooked = notify({ kind: "failed_logins", title: mail.subject, message: mailMessages[config.locale].failedLogins.body.replace("{count}", String(failures)), url: `${backgroundBaseUrl()}/admin`, data: { failures } }, `logins:${hour}`) > 0;
  return mailed || hooked;
}

/** The data disk is 90%+ full: one alert per day at most. */
export async function storageAlert(now = Date.now()): Promise<boolean> {
  const recipients = getAlertSettings().storage ? instanceRecipients() : [];
  if (!recipients.length && !webhooksFor("storage").length) return false;
  const disk = await storage().capacity();
  if (!disk) return false;
  const percent = Math.round(100 - (disk.free / disk.total) * 100);
  if (percent < 90) return false;
  const day = Math.floor(now / DAY);
  const free = formatBytes(disk.free, config.locale);
  const mail = storageMail({ ...common(), url: `${backgroundBaseUrl()}/admin`, percent, free });
  const mailed = recipients.map((to) => enqueueMail({ to, mail, kind: "alert:storage", dedupeKey: `storage:${day}:${to}` })).some(Boolean);
  const body = mailMessages[config.locale].storage.body.replace("{percent}", String(percent)).replace("{free}", free);
  const hooked = notify({ kind: "storage", title: mail.subject, message: body, url: `${backgroundBaseUrl()}/admin`, data: { percent, freeBytes: disk.free } }, `storage:${day}`) > 0;
  return mailed || hooked;
}

/** The levels of an event's storage limit its hosts hear about, in percent. */
const EVENT_STORAGE_LEVELS = [80, 100] as const;

/**
 * An event with a storage limit got to 80% of it, then to 100%: one alert per
 * level, to the event's hosts (the "storage" alert setting) and to the webhooks
 * subscribed to `storage`. Going back under a level (the hosts raised the limit
 * or deleted photos) lets it alert again later.
 */
export function eventStorageAlerts(): number {
  const byEmail = getAlertSettings().storage;
  if (!byEmail && !webhooksFor("storage").length) return 0;
  const rows = getDb().select().from(events).where(and(isNull(events.endedAt), gt(events.maxStorageMb, 0))).all();
  let queued = 0;
  for (const event of rows) {
    const limit = eventStorageLimit(event);
    if (limit === null) continue;
    const used = eventUsedBytes(event.id);
    const percent = Math.floor((used / limit) * 100);
    const level = [...EVENT_STORAGE_LEVELS].reverse().find((l) => percent >= l) ?? 0;
    const key = `alert:eventStorage:${event.id}`;
    const last = Number(readSetting(key) ?? 0);
    if (level <= last) {
      if (level < last) writeSetting(key, String(level));
      continue;
    }
    const url = `${backgroundBaseUrl()}/admin/events/${event.id}`;
    const full = level >= 100;
    const vars = { used: formatBytes(used, config.locale), limit: formatBytes(limit, config.locale) };
    const mail = eventStorageMail({ ...common(), event: event.name, accent: event.accentColor, url, percent: Math.min(percent, 100), full, ...vars });
    for (const to of byEmail ? eventRecipients(event.id) : []) {
      if (enqueueMail({ to, mail, kind: "alert:eventStorage", eventId: event.id, dedupeKey: `eventStorage:${event.id}:${level}:${to}` })) queued++;
    }
    const m = mailMessages[config.locale].eventStorage;
    const message = (full ? m.bodyFull : m.body).replace("{event}", event.name).replace("{used}", vars.used).replace("{limit}", vars.limit);
    queued += notify({ kind: "storage", title: mail.subject, message, url, event: { id: event.id, name: event.name }, data: { percent, usedBytes: used, limitBytes: limit } }, `eventStorage:${event.id}:${level}`);
    writeSetting(key, String(level));
  }
  return queued;
}

/** Tells subscribed webhooks a guest left a message; email stays quiet, the summary counts them. */
export function guestbookNotice(event: Pick<EventRow, "id" | "name">, message: { guestName: string | null; text: string; hasAudio: boolean }): void {
  const m = mailMessages[config.locale].notice;
  const lines = [message.guestName ? m.from.replace("{name}", message.guestName) : "", message.text, message.hasAudio ? m.voiceNote : ""].filter(Boolean);
  notify({ kind: "guestbook_message", title: m.guestbook.replace("{event}", event.name), message: lines.join("\n").slice(0, 1000), url: `${backgroundBaseUrl()}/admin/events/${event.id}?tab=guestbook`, event: { id: event.id, name: event.name } });
}
