/**
 * Room held under an event's storage limit for the files being written right
 * now. A file is checked once it has fully arrived, with its real size, just
 * before it is written: the bytes it holds count until its row is in the
 * database, where `eventUsedBytes` counts it. Guests sending at the same moment
 * (a script that drops its cookie is a new guest each time) therefore can't all
 * pass together, and a slow upload holds nothing while it trickles in. One file
 * may still take the event past its limit, never several.
 */
const globalForReservations = globalThis as unknown as { guestrollStorageReservations?: Map<string, number> };
const inFlight = (globalForReservations.guestrollStorageReservations ??= new Map<string, number>());

export interface Reservation {
  release(): void;
}

/**
 * `limit` in bytes (null: no limit, nothing held), `usedBytes` what the event
 * stores now, read with no await before this call, `bytes` the file's size.
 * "full": the event can't take it.
 */
export function claimStorage(eventId: string, limit: number | null, usedBytes: number, bytes: number): Reservation | "full" | null {
  if (limit === null) return null;
  const held = inFlight.get(eventId) ?? 0;
  if (usedBytes + held >= limit) return "full";
  inFlight.set(eventId, held + bytes);
  let released = false;
  return {
    release() {
      if (released) return;
      released = true;
      const left = (inFlight.get(eventId) ?? 0) - bytes;
      if (left > 0) inFlight.set(eventId, left);
      else inFlight.delete(eventId);
    },
  };
}

/** What the event's files being written hold, in bytes. */
export const reservedStorage = (eventId: string): number => inFlight.get(eventId) ?? 0;
