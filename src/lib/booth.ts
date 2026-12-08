import "server-only";
import { timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { events, type EventRow } from "@/lib/db/schema";
import type { GuestSession } from "@/lib/auth/session";
import { randomToken } from "@/lib/security/ids";

/** Turns the booth on, or gives it a new link: the previous one stops working at once. */
export function newBoothKey(eventId: string): string {
  const key = randomToken(24);
  getDb().update(events).set({ boothKey: key }).where(eq(events.id, eventId)).run();
  return key;
}

export function disableBooth(eventId: string): void {
  getDb().update(events).set({ boothKey: null }).where(eq(events.id, eventId)).run();
}

export function boothKeyMatches(event: Pick<EventRow, "boothKey">, key: unknown): boolean {
  if (!event.boothKey || typeof key !== "string") return false;
  const a = Buffer.from(event.boothKey);
  const b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** This device was set up as the event's booth, with the key still current. */
export function isBooth(event: Pick<EventRow, "id" | "boothKey">, session: GuestSession): boolean {
  return boothKeyMatches(event, session.booths?.[event.id]);
}

/**
 * This device was set up as the event's booth at some point, whatever its key
 * is worth now: a kiosk stays a shared device once the booth is turned off or
 * its key replaced, and never writes captions (see `captionWrite`).
 */
export function boothDevice(event: Pick<EventRow, "id">, session: GuestSession): boolean {
  return session.booths?.[event.id] !== undefined;
}

/**
 * Booths a device's cookie remembers: the most recent ones, of events whose
 * access it still holds. With the 50 events of access and the places it may
 * also hold, the cookie stays under the 4 KB browsers accept (see the guest
 * session test). A booth dropped from the cookie is set up again the next
 * time its link is opened: the booth page sends its key on every load.
 */
export const REMEMBERED_BOOTHS = 5;

/** Records this device as the event's booth (the caller saves the session); `unlocked` must already hold the event. */
export function rememberBooth(session: GuestSession, eventId: string, key: string): void {
  const unlocked = new Set(session.unlocked);
  const others = Object.entries(session.booths ?? {}).filter(([id, value]) => id !== eventId && typeof value === "string" && unlocked.has(id));
  session.booths = Object.fromEntries([...others.slice(-(REMEMBERED_BOOTHS - 1)), [eventId, key]]);
}
