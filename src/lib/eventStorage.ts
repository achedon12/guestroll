import "server-only";
import { eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { messages, photos } from "@/lib/db/schema";

/** A megabyte as the admin shows sizes (see lib/format.ts). */
export const MB = 1024 * 1024;

/**
 * What an event stores: its photos and videos (as received, the copies the server
 * makes left out) and its voice notes. Everything counts, the hosts' imports and
 * photographer links included, but only guests are stopped by the limit.
 */
export function eventUsedBytes(eventId: string): number {
  const db = getDb();
  const p = db.select({ bytes: sql<number>`coalesce(sum(${photos.bytes}), 0)` }).from(photos).where(eq(photos.eventId, eventId)).get();
  const m = db.select({ bytes: sql<number>`coalesce(sum(${messages.audioBytes}), 0)` }).from(messages).where(eq(messages.eventId, eventId)).get();
  return Number(p?.bytes ?? 0) + Number(m?.bytes ?? 0);
}

/** The event's limit in bytes, or null without one. */
export function eventStorageLimit(event: { maxStorageMb?: number }): number | null {
  return event.maxStorageMb && event.maxStorageMb > 0 ? event.maxStorageMb * MB : null;
}
