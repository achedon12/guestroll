import "server-only";
import { inArray, sql, type SQL } from "drizzle-orm";
import { unionAll } from "drizzle-orm/sqlite-core";
import { MB } from "@/lib/constants";
import { getDb } from "@/lib/db/client";
import { events, messages, photos } from "@/lib/db/schema";

/**
 * What an event stores: its photos and videos (as received, the copies the server
 * makes left out) and its voice notes. Everything counts, the hosts' imports and
 * photographer links included, but only guests are stopped by the limit.
 */
export function eventUsedBytes(eventId: string): number {
  return usedBytesByEvent([eventId]).get(eventId) ?? 0;
}

/** The same for several events (`null`: all of them), in one query. An event that stores nothing isn't in the map. */
export function usedBytesByEvent(ids: string[] | null): Map<string, number> {
  const db = getDb();
  const rows = unionAll(
    db.select({ eventId: photos.eventId, bytes: sql<number>`coalesce(sum(${photos.bytes}), 0)` }).from(photos).where(ids ? inArray(photos.eventId, ids) : undefined).groupBy(photos.eventId),
    db.select({ eventId: messages.eventId, bytes: sql<number>`coalesce(sum(${messages.audioBytes}), 0)` }).from(messages).where(ids ? inArray(messages.eventId, ids) : undefined).groupBy(messages.eventId),
  ).all();
  const used = new Map<string, number>();
  for (const { eventId, bytes } of rows) used.set(eventId, (used.get(eventId) ?? 0) + Number(bytes));
  return used;
}

/** What each event of a query on `events` stores, to sort by it. */
export const usedBytesOfRow: SQL<number> = sql<number>`(
  (select coalesce(sum(${photos.bytes}), 0) from ${photos} where ${photos.eventId} = ${events.id})
  + (select coalesce(sum(${messages.audioBytes}), 0) from ${messages} where ${messages.eventId} = ${events.id})
)`;

/** The event's limit in bytes, or null without one. */
export function eventStorageLimit(event: { maxStorageMb?: number }): number | null {
  return event.maxStorageMb && event.maxStorageMb > 0 ? event.maxStorageMb * MB : null;
}
