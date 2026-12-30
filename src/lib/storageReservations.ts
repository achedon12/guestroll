/**
 * Room held for the uploads an event is receiving right now. The storage limit
 * is checked before a file arrives and the file is counted once stored: without
 * this, guests sending at the same moment (a script that drops its cookie is a
 * new guest each time) would all pass the check before any of them is counted.
 * Each upload holds the most it may write; while others are in flight and could
 * reach the limit, the next one is asked to retry. One file may still take the
 * event past its limit, never several.
 */
const globalForReservations = globalThis as unknown as { guestrollStorageReservations?: Map<string, number> };
const inFlight = (globalForReservations.guestrollStorageReservations ??= new Map<string, number>());

export interface Reservation {
  release(): void;
}

/**
 * `limit` in bytes (null: no limit, nothing held), `usedBytes` what the event
 * already stores, `upTo` the most this upload may write. "busy": retry shortly.
 */
export function reserveStorage(eventId: string, limit: number | null, usedBytes: number, upTo: number): Reservation | "busy" | null {
  if (limit === null) return null;
  const held = inFlight.get(eventId) ?? 0;
  if (held > 0 && usedBytes + held >= limit) return "busy";
  inFlight.set(eventId, held + upTo);
  let released = false;
  return {
    release() {
      if (released) return;
      released = true;
      const left = (inFlight.get(eventId) ?? 0) - upTo;
      if (left > 0) inFlight.set(eventId, left);
      else inFlight.delete(eventId);
    },
  };
}

/** What the event's uploads in flight hold, in bytes. */
export const reservedStorage = (eventId: string): number => inFlight.get(eventId) ?? 0;
