import "server-only";
import { and, count, desc, eq, isNull, like } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { photos, uploadLinks, type UploadLinkRow } from "@/lib/db/schema";
import { newId, randomToken } from "@/lib/security/ids";

/**
 * Photographer links: a private address that only uploads to one event (see
 * `uploadLinks` in the schema). The token is the whole secret, like a gallery
 * link's: 32 characters over 31 symbols, about 158 bits.
 */

export const UPLOAD_TOKEN_PATTERN = /^[a-z0-9]{32}$/;
/** Links per event: a photographer or two, a second shooter, a videographer. */
export const MAX_UPLOAD_LINKS = 20;

/** The pseudo-guest a link's photos are grouped under (stats, ZIP names, the guest filter). */
export const linkGuestId = (linkId: string) => `link:${linkId}`;

export interface UploadLinkInput {
  eventId: string;
  credit: string;
  holdForReview: boolean;
  /** Epoch ms, or null for a link that never expires. */
  expiresAt: number | null;
}

export class TooManyUploadLinks extends Error {
  constructor() {
    super("too_many_upload_links");
  }
}

export function createUploadLink(input: UploadLinkInput): UploadLinkRow {
  return getDb().transaction((tx) => {
    const open = tx.select({ n: count() }).from(uploadLinks).where(and(eq(uploadLinks.eventId, input.eventId), isNull(uploadLinks.revokedAt))).get()?.n ?? 0;
    if (open >= MAX_UPLOAD_LINKS) throw new TooManyUploadLinks();
    return tx
      .insert(uploadLinks)
      .values({ id: newId(), eventId: input.eventId, token: randomToken(32), credit: input.credit, holdForReview: input.holdForReview, expiresAt: input.expiresAt })
      .returning()
      .get();
  });
}

export function listUploadLinks(eventId: string): UploadLinkRow[] {
  return getDb().select().from(uploadLinks).where(eq(uploadLinks.eventId, eventId)).orderBy(desc(uploadLinks.createdAt)).all();
}

/** Photos each link brought that are still there (any status), by link id. */
export function countLinkPhotos(eventId: string): Map<string, number> {
  const rows = getDb()
    .select({ guestId: photos.guestId, n: count() })
    .from(photos)
    .where(and(eq(photos.eventId, eventId), like(photos.guestId, "link:%")))
    .groupBy(photos.guestId)
    .all();
  return new Map(rows.map((r) => [r.guestId.slice("link:".length), r.n]));
}

/** The link stops working at once, an upload in progress included: each file checks it. */
export function revokeUploadLink(id: string, eventId: string): boolean {
  return (
    getDb()
      .update(uploadLinks)
      .set({ revokedAt: Date.now() })
      .where(and(eq(uploadLinks.id, id), eq(uploadLinks.eventId, eventId), isNull(uploadLinks.revokedAt)))
      .run().changes > 0
  );
}

export function getUploadLinkByToken(token: string): UploadLinkRow | undefined {
  if (!UPLOAD_TOKEN_PATTERN.test(token)) return undefined;
  return getDb().select().from(uploadLinks).where(eq(uploadLinks.token, token)).get();
}

export const isUploadLinkActive = (link: Pick<UploadLinkRow, "revokedAt" | "expiresAt">, now = Date.now()): boolean =>
  link.revokedAt === null && (link.expiresAt === null || link.expiresAt > now);

export function recordUploadLinkUse(id: string): void {
  getDb().update(uploadLinks).set({ lastUsedAt: Date.now() }).where(eq(uploadLinks.id, id)).run();
}

/** What the hosts see. */
export function toUploadLinkDto(link: UploadLinkRow, photoCount = 0) {
  return {
    id: link.id,
    token: link.token,
    credit: link.credit,
    holdForReview: link.holdForReview,
    expiresAt: link.expiresAt,
    revokedAt: link.revokedAt,
    lastUsedAt: link.lastUsedAt,
    createdAt: link.createdAt,
    photos: photoCount,
    active: isUploadLinkActive(link),
  };
}
export type UploadLinkDto = ReturnType<typeof toUploadLinkDto>;

/** The event's links as the hosts' list shows them, newest first, with their photos. */
export function photographerLinks(eventId: string): UploadLinkDto[] {
  const counts = countLinkPhotos(eventId);
  return listUploadLinks(eventId).map((l) => toUploadLinkDto(l, counts.get(l.id)));
}
