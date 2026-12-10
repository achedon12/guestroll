import "server-only";
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { messages, photos, souvenirPhotos, type EventRow } from "@/lib/db/schema";
import { eventMomentRanges } from "@/lib/eventMoments";
import { momentAt, NO_MOMENT, shotTime, type MomentRange } from "@/lib/moments";
import type { BookOptions } from "./options";

/** What a page needs of a photo: never its file, read one at a time while the book is written. */
export interface BookPhoto {
  id: string;
  width: number;
  height: number;
  favorite: boolean;
  guestName: string | null;
  /** The approved caption, or null. */
  caption: string | null;
  takenAt: number | null;
  createdAt: number;
}

export interface BookSection {
  /** Null for a book without moments: no divider page then. */
  moment: MomentRange | null;
  /** `none`: the photos taken outside every moment. */
  key: string;
  photos: BookPhoto[];
}

export interface BookContent {
  cover: BookPhoto | null;
  sections: BookSection[];
  /** Written messages, oldest first; empty unless asked for. */
  messages: { name: string | null; text: string }[];
  /** Photos in the book, all sections together. */
  total: number;
}

/**
 * The photos a book holds: published (visible) only, never a pending or hidden
 * one, never a video (a page can't play it). Sorted by when they were taken,
 * in one section per moment of the programme when it has one.
 */
export function bookContent(event: EventRow, options: BookOptions): BookContent {
  const filters = [eq(photos.eventId, event.id), eq(photos.status, "visible"), isNull(photos.mediaType)];
  if (options.scope === "favorites") filters.push(eq(photos.favorite, true));
  if (options.scope === "souvenir") {
    filters.push(sql`exists (select 1 from ${souvenirPhotos} where ${souvenirPhotos.eventId} = ${event.id} and ${souvenirPhotos.photoId} = ${photos.id} and ${souvenirPhotos.source} <> 'removed')`);
  }
  const rows: BookPhoto[] = getDb()
    .select({
      id: photos.id,
      width: photos.width,
      height: photos.height,
      favorite: photos.favorite,
      guestName: photos.guestName,
      caption: sql<string | null>`case when ${photos.captionStatus} = 'visible' then ${photos.caption} end`,
      takenAt: photos.takenAt,
      createdAt: photos.createdAt,
    })
    .from(photos)
    .where(and(...filters))
    .all()
    .sort((a, b) => shotTime(a) - shotTime(b) || a.id.localeCompare(b.id));

  const ranges = eventMomentRanges(event);
  const wanted = (key: string) => options.moments.length === 0 || options.moments.includes(key);
  let sections: BookSection[];
  if (ranges.length === 0) {
    sections = rows.length > 0 ? [{ moment: null, key: "", photos: rows }] : [];
  } else {
    const byMoment = new Map<string, BookPhoto[]>();
    for (const photo of rows) {
      const key = momentAt(ranges, shotTime(photo))?.id ?? NO_MOMENT;
      if (!wanted(key)) continue;
      byMoment.set(key, [...(byMoment.get(key) ?? []), photo]);
    }
    sections = [...ranges.map((r) => ({ moment: r as MomentRange | null, key: r.id })), { moment: null, key: NO_MOMENT }]
      .map((s) => ({ ...s, photos: byMoment.get(s.key) ?? [] }))
      .filter((s) => s.photos.length > 0);
  }
  const inBook = sections.flatMap((s) => s.photos);
  // The hosts' pick may come from outside the selection (a favorite for a book of one moment): still a published photo of the event.
  const picked = options.coverPhotoId
    ? (rows.find((p) => p.id === options.coverPhotoId) ??
      getDb()
        .select({ id: photos.id, width: photos.width, height: photos.height, favorite: photos.favorite, guestName: photos.guestName, caption: sql<null>`null`, takenAt: photos.takenAt, createdAt: photos.createdAt })
        .from(photos)
        .where(and(eq(photos.id, options.coverPhotoId), eq(photos.eventId, event.id), eq(photos.status, "visible"), isNull(photos.mediaType)))
        .get())
    : undefined;
  const cover = picked ?? inBook.find((p) => p.favorite) ?? inBook[0] ?? null;

  // A book of some moments only keeps the messages written during them, as for the photos.
  const kept = (m: { createdAt: number }) => ranges.length === 0 || wanted(momentAt(ranges, m.createdAt)?.id ?? NO_MOMENT);
  const book = options.guestbook
    ? getDb()
        .select({ name: messages.guestName, text: messages.text, createdAt: messages.createdAt })
        .from(messages)
        .where(and(eq(messages.eventId, event.id), eq(messages.status, "visible"), ne(messages.text, "")))
        .orderBy(asc(messages.createdAt), asc(messages.id))
        .all()
        .filter(kept)
        .map(({ name, text }) => ({ name, text }))
    : [];
  return { cover, sections, messages: book, total: inBook.length };
}
