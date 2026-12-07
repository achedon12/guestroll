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
  it("shows on the Share tab of an event that is over and went well", () => {
    expect(supportCardMoment(owner, { kind: "eventEnded", ended: true, photos: N, pending: 0 })).toBe("eventEnded");
    expect(supportCardMoment(owner, { kind: "eventEnded", ended: true, photos: N * 10, pending: 0 })).toBe("eventEnded");
  });

  it("waits for the event to end, for real use and for moderation to be done", () => {
    expect(supportCardMoment(owner, { kind: "eventEnded", ended: false, photos: N * 10, pending: 0 })).toBeNull();
    expect(supportCardMoment(owner, { kind: "eventEnded", ended: true, photos: N - 1, pending: 0 })).toBeNull();
    expect(supportCardMoment(owner, { kind: "eventEnded", ended: true, photos: N * 10, pending: 1 })).toBeNull();
  });

  it("shows on the dashboard once a recent event has real use and nothing needs attention", () => {
    expect(supportCardMoment(owner, { kind: "dashboard", recentPhotoCounts: [0, N, 3], attention: 0 })).toBe("dashboard");
    expect(supportCardMoment(owner, { kind: "dashboard", recentPhotoCounts: [N - 1, 2], attention: 0 })).toBeNull();
    expect(supportCardMoment(owner, { kind: "dashboard", recentPhotoCounts: [], attention: 0 })).toBeNull();
    expect(supportCardMoment(owner, { kind: "dashboard", recentPhotoCounts: [N * 10], attention: 1 })).toBeNull();
  });

  it("never shows when support links are off, to an organizer, or in demo mode", () => {
    const good = { kind: "eventEnded", ended: true, photos: N * 10, pending: 0 } as const;
    const dash = { kind: "dashboard", recentPhotoCounts: [N * 10], attention: 0 } as const;
    for (const context of [{ ...owner, enabled: false }, { ...owner, role: "organizer" as const }, { ...owner, demo: true }]) {
      expect(supportCardMoment(context, good)).toBeNull();
      expect(supportCardMoment(context, dash)).toBeNull();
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
