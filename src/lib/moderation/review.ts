import "server-only";
import { and, count, eq, gt, gte, inArray, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { photoReactions, photos, type EventRow, type PhotoRow } from "@/lib/db/schema";
import { BRIGHT_ABOVE, DARK_BELOW, UNIFORM_BELOW } from "@/lib/images/analysis";
import { eventBlurThreshold, type PhotoDto } from "@/lib/photos";
import { spotCondition } from "@/lib/spots";
import { distanceInGroup, duplicateGroups, type DuplicateGroup, type GroupMember } from "./groups";
import { NUDITY_FLAG_AT, photoFlags, type Flag } from "./reasons";
import { checkOf, readAutoModeration, REVIEW_REASONS, type AutoModeration, type ReviewReason } from "./settings";

/**
 * "To review": the photos the automatic checks flagged, for the hosts only.
 * The SQL here and `photoFlags` (lib/moderation/reasons.ts) say the same thing,
 * one to filter and count, the other to explain each photo.
 */

export interface ReviewContext {
  settings: AutoModeration;
  blurryBelow: number;
}

export function reviewContext(event: Pick<EventRow, "id" | "autoModeration">, blurryBelow = eventBlurThreshold(event.id)): ReviewContext {
  return { settings: readAutoModeration(event.autoModeration), blurryBelow };
}

/** What the admins see on a photo listed under "To review". */
export interface PhotoReview {
  /** Most certain first. */
  flags: Flag[];
  /** Set aside by these checks: approving or keeping it shows it to guests. */
  held: boolean;
  /** Its group of near-duplicates, when it is in one. */
  group?: { id: string; size: number; best: boolean };
}

/** Not dealt with yet: no "Keep", not hidden. Videos are never analysed. */
const open = and(isNull(photos.reviewedAt), ne(photos.status, "hidden"), isNull(photos.mediaType))!;
const uniform = sql`(${photos.contrast} < ${UNIFORM_BELOW} and ${photos.brightness} >= 0)`;
const notUniform = sql`not coalesce(${uniform}, 0)`;
// A link to or from another photo still in the album (the group, see lib/moderation/groups.ts).
const duplicated = sql`(exists (select 1 from photos d where d.duplicate_of = ${photos.id} and d.status <> 'hidden') or exists (select 1 from photos r where r.id = ${photos.duplicateOf} and r.status <> 'hidden'))`;

function reasonSql(reason: ReviewReason, ctx: ReviewContext): SQL | null {
  if (ctx.settings[checkOf(reason)] === "off") return null;
  switch (reason) {
    case "nudity":
      return gte(photos.nudity, NUDITY_FLAG_AT);
    case "pocket":
      return uniform;
    case "blurry":
      return and(lt(photos.sharpness, ctx.blurryBelow), notUniform)!;
    case "dark":
      return and(gte(photos.brightness, 0), lt(photos.brightness, DARK_BELOW), notUniform)!;
    case "bright":
      return and(gt(photos.brightness, BRIGHT_ABOVE), notUniform)!;
    case "duplicate":
      return duplicated;
  }
}

/** The photos under "To review", for one reason or any. */
export function reviewFilter(ctx: ReviewContext, reason?: ReviewReason): SQL {
  const reasons = (reason ? [reason] : REVIEW_REASONS).map((r) => reasonSql(r, ctx)).filter((s): s is SQL => s !== null);
  return reasons.length ? and(open, or(...reasons))! : sql`0`;
}

export type ReviewCounts = { review: number; reasons: Record<ReviewReason, number> };

/** How many photos "To review" lists, and for each reason, in one pass over the event's rows. */
export function countReview(eventId: string, ctx: ReviewContext, options: { challengeId?: string; spotId?: string; moment?: SQL } = {}): ReviewCounts {
  const filters: SQL[] = [eq(photos.eventId, eventId), open];
  if (options.challengeId) filters.push(eq(photos.challengeId, options.challengeId));
  const spot = spotCondition(photos.spotId, options.spotId);
  if (spot) filters.push(spot);
  if (options.moment) filters.push(options.moment);
  const when = (condition: SQL | null) => (condition ? sql<number>`coalesce(sum(case when ${condition} then 1 else 0 end), 0)` : sql<number>`0`);
  const row = getDb()
    .select({
      review: when(reviewFilter(ctx)),
      ...(Object.fromEntries(REVIEW_REASONS.map((r) => [r, when(reasonSql(r, ctx))])) as Record<ReviewReason, SQL<number>>),
    })
    .from(photos)
    .where(and(...filters))
    .get() as Record<string, unknown> | undefined;
  const n = (v: unknown) => Number(v ?? 0);
  return { review: n(row?.review), reasons: Object.fromEntries(REVIEW_REASONS.map((r) => [r, n(row?.[r])])) as Record<ReviewReason, number> };
}

/**
 * The event's photos that take part in a duplicate link, with what picking the
 * best of a group needs: a handful of rows, through the `duplicate_of` index.
 */
function linkedPhotos(eventId: string, ctx: ReviewContext): { members: GroupMember[]; hashes: Map<string, string | null> } {
  const db = getDb();
  const rows = db
    .select()
    .from(photos)
    .where(
      and(
        eq(photos.eventId, eventId),
        or(sql`${photos.duplicateOf} is not null`, sql`${photos.id} in (select duplicate_of from photos where event_id = ${eventId} and duplicate_of is not null)`),
      ),
    )
    .all();
  const ids = rows.map((r) => r.id);
  const hearts = new Map(
    ids.length
      ? db
          .select({ photoId: photoReactions.photoId, n: count() })
          .from(photoReactions)
          .where(and(eq(photoReactions.eventId, eventId), inArray(photoReactions.photoId, ids)))
          .groupBy(photoReactions.photoId)
          .all()
          .map((r) => [r.photoId, r.n])
      : [],
  );
  const members = rows.map((r) => ({
    id: r.id,
    duplicateOf: r.duplicateOf,
    hash: r.hash,
    createdAt: r.createdAt,
    hidden: r.status === "hidden",
    favorite: r.favorite,
    hearts: hearts.get(r.id) ?? 0,
    sharpness: r.sharpness,
    guestId: r.guestId,
    spotId: r.spotId,
    // Its other flags: a blurry or dark copy is not the one to keep.
    flags: photoFlags({ ...r, duplicateDistance: null }, ctx.settings, ctx.blurryBelow).length,
  }));
  return { members, hashes: new Map(rows.map((r) => [r.id, r.hash])) };
}

function groupsOf(eventId: string, ctx: ReviewContext) {
  const { members, hashes } = linkedPhotos(eventId, ctx);
  return { ...duplicateGroups(members), hashes };
}

/** Each photo's flags, held state and group: admins only, on the page they list. */
export function withReview(dtos: PhotoDto[], rows: readonly PhotoRow[], ctx: ReviewContext): PhotoDto[] {
  if (rows.length === 0) return dtos;
  const { groupOf, hashes } = groupsOf(rows[0].eventId, ctx);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return dtos.map((dto) => {
    const row = byId.get(dto.id);
    if (!row || row.mediaType !== null) return dto;
    const reviewable = row.reviewedAt === null && row.status !== "hidden";
    const group = ctx.settings.duplicate === "off" ? undefined : groupOf.get(row.id);
    const flags = reviewable ? photoFlags({ ...row, duplicateDistance: distanceInGroup(row.id, group, hashes) }, ctx.settings, ctx.blurryBelow) : [];
    if (!flags.length && !row.held) return dto;
    const review: PhotoReview = { flags, held: row.held };
    if (group && reviewable) review.group = { id: group.id, size: group.members.length, best: group.best === row.id };
    return { ...dto, review };
  });
}

/**
 * "Keep": the hosts looked and the photo stays. It leaves "To review", and a
 * photo the checks set aside is shown, as an approval would.
 */
export function keepPhotos(ids: readonly string[], eventId: string, now = Date.now()): number {
  if (ids.length === 0) return 0;
  return getDb()
    .update(photos)
    .set({ reviewedAt: now, held: false, status: sql`case when ${photos.held} = 1 and ${photos.status} = 'pending' then 'visible' else ${photos.status} end` })
    .where(and(eq(photos.eventId, eventId), inArray(photos.id, [...ids])))
    .run().changes;
}

/**
 * "Keep the best of each group": for every group a selected photo belongs to,
 * its best photo is kept (see `keepPhotos`) and the others are hidden, never
 * deleted. A selected photo in no group is simply kept.
 */
export function keepBest(ids: readonly string[], eventId: string, ctx: ReviewContext, now = Date.now()): { kept: number; hidden: number } {
  if (ids.length === 0) return { kept: 0, hidden: 0 };
  const { groupOf } = groupsOf(eventId, ctx);
  const keep = new Set<string>();
  const hide = new Set<string>();
  const seen = new Set<DuplicateGroup>();
  for (const id of ids) {
    const group = groupOf.get(id);
    if (!group) {
      keep.add(id);
      continue;
    }
    if (seen.has(group)) continue;
    seen.add(group);
    for (const member of group.members) (member === group.best ? keep : hide).add(member);
  }
  return getDb().transaction(() => {
    const kept = keepPhotos([...keep], eventId, now);
    const hidden = hide.size
      ? getDb()
          .update(photos)
          .set({ status: "hidden", held: false, reviewedAt: now })
          .where(and(eq(photos.eventId, eventId), inArray(photos.id, [...hide])))
          .run().changes
      : 0;
    return { kept, hidden };
  });
}
