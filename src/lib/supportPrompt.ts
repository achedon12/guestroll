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
 * - never while a photo waits for approval anywhere in the account's scope,
 *   ended events included: moderation comes first;
 * - only after real use: an event over with at least `SUPPORT_MIN_PHOTOS`
 *   visible photos (on its Share tab, or on the dashboard when it is one of
 *   the recent events and nothing needs attention).
 *
 * In the browser, `supportCardAllowed` reads what was answered: "Later" hides
 * the card for 14 days, "Don't show again" for good. A stored date further
 * than 14 days away (a clock set wrong, a hand-edited value) counts as 14
 * days from now. Answering in one tab hides the card in the others. If storage is refused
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

export interface SupportUsage {
  /** The events the page is about: the event of the Share tab, or the dashboard's recent ones. */
  events: readonly { ended: boolean; visiblePhotos: number }[];
  /** Photos waiting for approval across everything the account manages, ended events included. */
  pending: number;
  /** Something else needs the host first (the dashboard's "Needs attention": uploads closing, an event today). */
  busy?: boolean;
}

/**
 * The one rule for both pages: an event that is over with at least
 * `SUPPORT_MIN_PHOTOS` visible photos, no photo waiting for approval anywhere
 * in the account's scope, and nothing else needing attention. Returns
 * `moment` when the card may show there, null otherwise.
 */
export function supportCardMoment(context: SupportContext, moment: SupportMoment, usage: SupportUsage): SupportMoment | null {
  if (!context.enabled || context.role !== "owner" || context.demo) return null;
  if (usage.pending > 0 || usage.busy) return null;
  return usage.events.some((e) => e.ended && e.visiblePhotos >= SUPPORT_MIN_PHOTOS) ? moment : null;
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

/**
 * What this browser answered, or null when it can't remember anything. A
 * "Later" further away than 14 days is brought back to 14 days from `now`,
 * and stored so, so the card can't stay hidden for years by mistake.
 */
export function readSupportMemory(now = Date.now()): SupportMemory | null {
  const store = storage();
  if (!store) return null;
  try {
    const memory = parseSupportMemory(store.getItem(SUPPORT_STORAGE_KEY));
    if (memory.hiddenUntil > now + SUPPORT_DISMISS_MS) {
      memory.hiddenUntil = now + SUPPORT_DISMISS_MS;
      store.setItem(SUPPORT_STORAGE_KEY, JSON.stringify(memory));
    }
    return memory;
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
  write({ ...(readSupportMemory(now) ?? EMPTY), hiddenUntil: now + SUPPORT_DISMISS_MS });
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
