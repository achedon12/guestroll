import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dismissSupportForever,
  dismissSupportLater,
  parseSupportMemory,
  readSupportMemory,
  SUPPORT_DISMISS_MS,
  SUPPORT_MIN_PHOTOS,
  SUPPORT_STORAGE_KEY,
  supportCardAllowed,
  supportCardMoment,
  type SupportContext,
} from "@/lib/supportPrompt";

/**
 * The admin's support card: at a good moment only, for an owner of a real
 * instance, and never again once answered (14 days for "Later").
 */
const owner: SupportContext = { enabled: true, role: "owner", demo: false };
const N = SUPPORT_MIN_PHOTOS;

describe("supportCardMoment", () => {
  const over = (visiblePhotos: number) => ({ ended: true, visiblePhotos });
  const running = (visiblePhotos: number) => ({ ended: false, visiblePhotos });

  it("shows once an event is over with enough visible photos and nothing waits", () => {
    expect(supportCardMoment(owner, "eventEnded", { events: [over(N)], pending: 0 })).toBe("eventEnded");
    expect(supportCardMoment(owner, "dashboard", { events: [running(3), over(N * 10)], pending: 0 })).toBe("dashboard");
  });

  it("waits for the event to end: an open event with many photos is mid-party", () => {
    expect(supportCardMoment(owner, "dashboard", { events: [running(N * 10)], pending: 0 })).toBeNull();
    expect(supportCardMoment(owner, "eventEnded", { events: [running(N * 10)], pending: 0 })).toBeNull();
  });

  it("counts visible photos only, on an event that is over", () => {
    expect(supportCardMoment(owner, "dashboard", { events: [over(N - 1), running(N * 10)], pending: 0 })).toBeNull();
    expect(supportCardMoment(owner, "dashboard", { events: [], pending: 0 })).toBeNull();
  });

  it("never while a photo waits for approval anywhere, ended events included", () => {
    expect(supportCardMoment(owner, "dashboard", { events: [over(N * 10)], pending: 1 })).toBeNull();
    expect(supportCardMoment(owner, "eventEnded", { events: [over(N * 10)], pending: 2 })).toBeNull();
  });

  it("never while something else needs attention on the dashboard", () => {
    expect(supportCardMoment(owner, "dashboard", { events: [over(N * 10)], pending: 0, busy: true })).toBeNull();
  });

  it("never when support links are off, to an organizer, or in demo mode", () => {
    for (const context of [{ ...owner, enabled: false }, { ...owner, role: "organizer" as const }, { ...owner, demo: true }]) {
      expect(supportCardMoment(context, "eventEnded", { events: [over(N * 10)], pending: 0 })).toBeNull();
      expect(supportCardMoment(context, "dashboard", { events: [over(N * 10)], pending: 0 })).toBeNull();
    }
  });
});

describe("supportCardAllowed", () => {
  const now = 1_800_000_000_000;

  it("shows when nothing was answered", () => {
    expect(supportCardAllowed({ hiddenUntil: 0, never: false }, now)).toBe(true);
  });

  it("hides for 14 days after Later, then shows again", () => {
    expect(SUPPORT_DISMISS_MS).toBe(14 * 24 * 60 * 60 * 1000);
    const memory = { hiddenUntil: now + SUPPORT_DISMISS_MS, never: false };
    expect(supportCardAllowed(memory, now)).toBe(false);
    expect(supportCardAllowed(memory, now + SUPPORT_DISMISS_MS - 1)).toBe(false);
    expect(supportCardAllowed(memory, now + SUPPORT_DISMISS_MS)).toBe(true);
  });

  it("hides for good after Don't show again", () => {
    expect(supportCardAllowed({ hiddenUntil: 0, never: true }, now)).toBe(false);
    expect(supportCardAllowed({ hiddenUntil: 0, never: true }, now + 10 * SUPPORT_DISMISS_MS)).toBe(false);
  });

  it("hides when the browser can't remember the answer", () => {
    expect(supportCardAllowed(null, now)).toBe(false);
  });
});

describe("parseSupportMemory", () => {
  it("reads nothing from a missing or malformed value", () => {
    for (const raw of [null, "", "nope", "null", "[]", "42", '{"hiddenUntil":"soon","never":"yes"}', '{"hiddenUntil":1e999}']) {
      expect(parseSupportMemory(raw), String(raw)).toEqual({ hiddenUntil: 0, never: false });
    }
    expect(parseSupportMemory('{"hiddenUntil":5,"never":true}')).toEqual({ hiddenUntil: 5, never: true });
  });
});

describe("in the browser", () => {
  const store = new Map<string, string>();
  const fake = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };

  beforeEach(() => {
    store.clear();
    vi.stubGlobal("localStorage", fake);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("remembers Later for 14 days, and Don't show again for good", () => {
    const now = Date.now();
    expect(supportCardAllowed(readSupportMemory(), now)).toBe(true);
    dismissSupportLater(now);
    expect(JSON.parse(store.get(SUPPORT_STORAGE_KEY)!)).toEqual({ hiddenUntil: now + SUPPORT_DISMISS_MS, never: false });
    expect(supportCardAllowed(readSupportMemory(), now + 1)).toBe(false);
    expect(supportCardAllowed(readSupportMemory(), now + SUPPORT_DISMISS_MS)).toBe(true);
    dismissSupportForever();
    expect(supportCardAllowed(readSupportMemory(), now + 100 * SUPPORT_DISMISS_MS)).toBe(false);
  });

  it("brings a Later further than 14 days away back to 14 days, and stores it so", () => {
    const now = Date.now();
    store.set(SUPPORT_STORAGE_KEY, JSON.stringify({ hiddenUntil: now + 1e12, never: false }));
    expect(readSupportMemory(now)).toEqual({ hiddenUntil: now + SUPPORT_DISMISS_MS, never: false });
    expect(JSON.parse(store.get(SUPPORT_STORAGE_KEY)!).hiddenUntil).toBe(now + SUPPORT_DISMISS_MS);
    expect(supportCardAllowed(readSupportMemory(now + SUPPORT_DISMISS_MS), now + SUPPORT_DISMISS_MS)).toBe(true);
    // Within 14 days: left as it is.
    store.set(SUPPORT_STORAGE_KEY, JSON.stringify({ hiddenUntil: now + 1000, never: false }));
    expect(readSupportMemory(now)?.hiddenUntil).toBe(now + 1000);
  });

  it("reads null, and writes nothing, when storage throws", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => undefined,
    });
    expect(readSupportMemory()).toBeNull();
    expect(() => dismissSupportLater(Date.now())).not.toThrow();
    expect(() => dismissSupportForever()).not.toThrow();
  });
});
