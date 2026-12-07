/**
 * When the admin's support card (`components/support/SupportCard.tsx`) may
 * show. The discreet link in the admin footer always shows (unless the
 * instance turned support links off); the card asks, so it follows rules:
 *
 * On the server, `supportCardMoment` picks the moment:
 * - only for an owner: they run the instance; an organizer is someone the
 *   owner let in for their party, not the person to ask;
 * - never in demo mode: the data is seeded, and a visitor trying the admin
 *   has not used anything yet;
 * - never while photos wait for approval: moderation comes first;
 * - only after real use: an event over with at least `SUPPORT_MIN_PHOTOS`
 *   photos (its Share tab), or the dashboard once a recent event has that
 *   many and nothing needs attention.
 *
 * In the browser, `supportCardAllowed` reads what was answered: "Later" hides
 * the card for 14 days, "Don't show again" for good. If storage is refused
 * (private mode, blocked site data) the card never shows: an answer that
 * can't be remembered would be asked again on every page.
 *
 * At most one card per page: only the dashboard and an event's Share tab have
 * one, at the end of the page, so it appears without moving anything above it.
 */
export const SUPPORT_DISMISS_MS = 14 * 24 * 60 * 60 * 1000;
export const SUPPORT_MIN_PHOTOS = 20;

export const SUPPORT_STORAGE_KEY = "guestroll_support";

export type SupportMoment = "dashboard" | "eventEnded";

export interface SupportContext {
  /** The instance shows support links at all (`supportLinks(config.support).length > 0`). */
  enabled: boolean;
  role: "owner" | "organizer";
  demo: boolean;
}

/**
 * The moment to show the card on, or null. `dashboard`: the photo counts of
 * the recent events and how many items need attention. `eventEnded`: whether
 * the event is over, its visible and pending photo counts.
 */
export function supportCardMoment(
  context: SupportContext,
  page: { kind: "dashboard"; recentPhotoCounts: readonly number[]; attention: number } | { kind: "eventEnded"; ended: boolean; photos: number; pending: number },
): SupportMoment | null {
  if (!context.enabled || context.role !== "owner" || context.demo) return null;
  if (page.kind === "dashboard") {
    return page.attention === 0 && page.recentPhotoCounts.some((n) => n >= SUPPORT_MIN_PHOTOS) ? "dashboard" : null;
  }
  return page.ended && page.pending === 0 && page.photos >= SUPPORT_MIN_PHOTOS ? "eventEnded" : null;
}

export interface SupportMemory {
  /** Timestamp (ms) until which the card stays hidden; 0 when never answered. */
  hiddenUntil: number;
  /** "Don't show again". */
  never: boolean;
}

const EMPTY: SupportMemory = { hiddenUntil: 0, never: false };

/** A stored value, cleaned: anything malformed reads as nothing answered. */
export function parseSupportMemory(raw: string | null): SupportMemory {
  if (!raw) return { ...EMPTY };
  try {
    const value = JSON.parse(raw) as Partial<SupportMemory> | null;
    return {
      hiddenUntil: typeof value?.hiddenUntil === "number" && Number.isFinite(value.hiddenUntil) ? value.hiddenUntil : 0,
      never: value?.never === true,
    };
  } catch {
    return { ...EMPTY };
  }
}

function storage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    // Some browsers expose it and throw on use: probe once.
    localStorage.setItem(`${SUPPORT_STORAGE_KEY}_probe`, "1");
    localStorage.removeItem(`${SUPPORT_STORAGE_KEY}_probe`);
    return localStorage;
  } catch {
    return null;
  }
}

/** What this browser answered, or null when it can't remember anything. */
export function readSupportMemory(): SupportMemory | null {
  const store = storage();
  if (!store) return null;
  try {
    return parseSupportMemory(store.getItem(SUPPORT_STORAGE_KEY));
  } catch {
    return null;
  }
}

function write(memory: SupportMemory) {
  try {
    storage()?.setItem(SUPPORT_STORAGE_KEY, JSON.stringify(memory));
  } catch {
    /* storage unavailable: nothing is remembered */
  }
}

/** "Later": no card for 14 days. */
export function dismissSupportLater(now: number) {
  write({ ...(readSupportMemory() ?? EMPTY), hiddenUntil: now + SUPPORT_DISMISS_MS });
}

/** "Don't show again": no card in this browser any more. The footer link stays. */
export function dismissSupportForever() {
  write({ ...(readSupportMemory() ?? EMPTY), never: true });
}

/** Whether the card may show in this browser now. */
export function supportCardAllowed(memory: SupportMemory | null, now: number): boolean {
  if (!memory || memory.never) return false;
  return memory.hiddenUntil <= now;
}
