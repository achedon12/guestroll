import { afterEach, describe, expect, it, vi } from "vitest";
import pkg from "../../package.json";
import { freshEnv } from "../helpers/env";

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.restoreAllMocks();
});

async function load(env: Record<string, string> = {}) {
  const fresh = await freshEnv(env);
  cleanup = fresh.cleanup;
  return { ...(await import("@/lib/anonymousStats/server")), settings: await import("@/lib/settings") };
}

const DAY = 24 * 3_600_000;
const NOON = Date.UTC(2026, 11, 8, 12);
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

interface Call {
  url: string;
  init: RequestInit;
}

/** A receiver answering `status`, recording every call. */
function receiver(status = 204) {
  const calls: Call[] = [];
  const fetcher = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    return new Response(null, { status });
  });
  return { calls, fetcher };
}

const instanceOf = (call: Call) => (JSON.parse(String(call.init.body)) as { instance: string }).instance;

describe("anonymous statistics", () => {
  it("send nothing by default, and make no id", async () => {
    const { maybeSendStats, statsForForm, settings } = await load();
    const { calls, fetcher } = receiver();
    for (let i = 0; i < 5; i++) expect(await maybeSendStats(NOON + i * DAY, fetcher)).toBe("off");
    expect(calls).toEqual([]);
    expect(settings.readSetting("anonymous_stats")).toBeUndefined();
    expect(statsForForm()).toMatchObject({ source: "none", enabled: false, instance: null, url: "https://stats.leoderoin.fr/v1/ping", userAgent: `guestroll/${pkg.version}`, version: pkg.version });
  });

  it("once turned on: one ping with exactly the id, the version and the arch, then one a day", async () => {
    const { maybeSendStats, setStatsSharing, statsForForm } = await load({ STATS_URL: "https://stats.example.test" });
    const { calls, fetcher } = receiver();
    expect(setStatsSharing(true, NOON, () => 0)).toBe(true);
    const { instance } = statsForForm();
    expect(instance).toMatch(UUID_V4);

    expect(await maybeSendStats(NOON, fetcher, () => 0.25)).toBe("sent");
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call.url).toBe("https://stats.example.test/v1/ping");
    expect(call.init.method).toBe("POST");
    expect(call.init.headers).toEqual({ "Content-Type": "application/json", "User-Agent": `guestroll/${pkg.version}` });
    expect(call.init.redirect).toBe("error");
    expect(call.init.signal).toBeInstanceOf(AbortSignal);
    const arch = process.arch === "x64" ? "amd64" : process.arch === "arm64" ? "arm64" : "other";
    expect(call.init.body).toBe(JSON.stringify({ instance, version: pkg.version, arch }));
    expect(Object.keys(JSON.parse(String(call.init.body)))).toEqual(["instance", "version", "arch"]);

    // Ticks later the same day: nothing.
    for (const later of [NOON + 60_000, NOON + 3_600_000, Date.UTC(2026, 11, 8, 23, 59)]) expect(await maybeSendStats(later, fetcher)).toBe("waiting");
    // The next day, after its random moment (06:00 with 0.25): one more, same id.
    expect(await maybeSendStats(Date.UTC(2026, 11, 9, 5, 59), fetcher)).toBe("waiting");
    expect(await maybeSendStats(Date.UTC(2026, 11, 9, 6, 0), fetcher, () => 0.9)).toBe("sent");
    expect(calls.map(instanceOf)).toEqual([instance, instance]);
    expect(await maybeSendStats(Date.UTC(2026, 11, 9, 23, 0), fetcher)).toBe("waiting");
  });

  it("wait for the jittered first moment after turning on", async () => {
    const { maybeSendStats, setStatsSharing } = await load();
    const { calls, fetcher } = receiver();
    setStatsSharing(true, NOON, () => 0.5);
    expect(await maybeSendStats(NOON + 14_999, fetcher)).toBe("waiting");
    expect(await maybeSendStats(NOON + 15_000, fetcher)).toBe("sent");
    expect(calls).toHaveLength(1);
  });

  it("delete the id when turned off, and make a new one when turned on again", async () => {
    const { maybeSendStats, setStatsSharing, statsForForm, settings } = await load();
    const { calls, fetcher } = receiver();
    setStatsSharing(true, NOON, () => 0);
    const first = statsForForm().instance;
    // Saving "on" again keeps it.
    setStatsSharing(true, NOON);
    expect(statsForForm().instance).toBe(first);
    await maybeSendStats(NOON, fetcher);

    setStatsSharing(false, NOON + 1);
    expect(settings.readSetting("anonymous_stats")).toBeUndefined();
    expect(statsForForm()).toMatchObject({ source: "none", enabled: false, instance: null });
    for (let i = 1; i < 4; i++) expect(await maybeSendStats(NOON + i * DAY, fetcher)).toBe("off");
    expect(calls).toHaveLength(1);

    setStatsSharing(true, NOON + 4 * DAY, () => 0);
    const second = statsForForm().instance;
    expect(second).toMatch(UUID_V4);
    expect(second).not.toBe(first);
    expect(await maybeSendStats(NOON + 4 * DAY, fetcher)).toBe("sent");
    expect(calls.map(instanceOf)).toEqual([first, second]);
  });

  it("fail silently, at debug level, and don't retry before the next day", async () => {
    const { maybeSendStats, setStatsSharing } = await load();
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
    const error = vi.spyOn(console, "error");
    const warn = vi.spyOn(console, "warn");
    setStatsSharing(true, NOON, () => 0);
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await maybeSendStats(NOON, down)).toBe("failed");
    for (let i = 1; i <= 30; i++) expect(await maybeSendStats(NOON + i * 60_000, down)).toBe("waiting");
    expect(down).toHaveBeenCalledTimes(1);
    expect(debug).toHaveBeenCalledWith("[stats] ping failed: fetch failed");

    // An unexpected answer is a failure too.
    const { fetcher } = receiver(500);
    expect(await maybeSendStats(NOON + DAY + DAY - 1, fetcher)).toBe("failed");
    expect(debug).toHaveBeenCalledWith("[stats] ping answered 500");
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("give up after 5 seconds on a receiver that doesn't answer", async () => {
    const { maybeSendStats, setStatsSharing } = await load();
    vi.spyOn(console, "debug").mockImplementation(() => {});
    setStatsSharing(true, NOON, () => 0);
    let timeout = 0;
    const hanging = vi.fn((_url: string, init: RequestInit = {}) => {
      const started = Date.now();
      return new Promise<Response>((_resolve, reject) =>
        init.signal?.addEventListener("abort", () => {
          timeout = Date.now() - started;
          reject(init.signal?.reason);
        }),
      );
    });
    expect(await maybeSendStats(NOON, hanging)).toBe("failed");
    expect(timeout).toBeGreaterThanOrEqual(4_900);
    expect(timeout).toBeLessThan(6_500);
  }, 10_000);

  it("ignore and delete a state edited by hand", async () => {
    const { maybeSendStats, statsForForm, settings } = await load();
    const { calls, fetcher } = receiver();
    for (const raw of ["{not json", JSON.stringify({ instance: "my-hostname", nextPingAt: 0, by: "admin" }), JSON.stringify({ instance: crypto.randomUUID(), nextPingAt: "soon", by: "admin" }), JSON.stringify({ instance: crypto.randomUUID(), nextPingAt: 0, by: "someone" })]) {
      settings.writeSetting("anonymous_stats", raw);
      expect(statsForForm().enabled).toBe(false);
      expect(settings.readSetting("anonymous_stats")).toBeUndefined();
      settings.writeSetting("anonymous_stats", raw);
      expect(await maybeSendStats(NOON, fetcher)).toBe("off");
    }
    expect(calls).toEqual([]);
  });

  it("follow ANONYMOUS_STATS=true over the form, and drop its id once the variable is gone", async () => {
    const first = await load({ ANONYMOUS_STATS: "true", STATS_URL: "https://stats.example.test" });
    const { calls, fetcher } = receiver();
    expect(first.statsSource()).toBe("env");
    expect(first.setStatsSharing(false)).toBe(false);
    // No owner action: the variable is the choice. The id is made on the first tick.
    expect(await first.maybeSendStats(Date.now(), fetcher, () => 0)).toBe("sent");
    expect(first.statsForForm()).toMatchObject({ source: "env", enabled: true });
    const dataDir = process.env.DATA_DIR!;

    // Same data folder, variable removed: an id the environment made goes with it.
    vi.resetModules();
    delete (globalThis as Record<string, unknown>).guestrollDb;
    vi.stubEnv("ANONYMOUS_STATS", "");
    vi.stubEnv("DATA_DIR", dataDir);
    const second = await import("@/lib/anonymousStats/server");
    expect(second.statsForForm()).toMatchObject({ source: "none", enabled: false, instance: null });
    expect(await second.maybeSendStats(Date.now() + 3 * DAY, fetcher)).toBe("off");
    expect(calls).toHaveLength(1);
  });

  it("stay off with ANONYMOUS_STATS=false, deleting an id an owner made", async () => {
    const first = await load();
    first.setStatsSharing(true, NOON);
    const dataDir = process.env.DATA_DIR!;
    vi.resetModules();
    delete (globalThis as Record<string, unknown>).guestrollDb;
    vi.stubEnv("ANONYMOUS_STATS", "false");
    vi.stubEnv("DATA_DIR", dataDir);
    const second = await import("@/lib/anonymousStats/server");
    const { calls, fetcher } = receiver();
    expect(await second.maybeSendStats(NOON + DAY, fetcher)).toBe("off");
    expect(second.statsForForm()).toMatchObject({ source: "env", enabled: false, instance: null });
    expect(second.setStatsSharing(true)).toBe(false);
    expect(calls).toEqual([]);
  });

  it("never run in a public demo, whatever the environment says", async () => {
    const { maybeSendStats, setStatsSharing, statsSuggestionAllowed, settings } = await load({ DEMO_MODE: "true", ANONYMOUS_STATS: "true" });
    const { calls, fetcher } = receiver();
    expect(setStatsSharing(true)).toBe(false);
    expect(await maybeSendStats(Date.now() + DAY, fetcher)).toBe("off");
    expect(settings.readSetting("anonymous_stats")).toBeUndefined();
    expect(statsSuggestionAllowed("owner")).toBe(false);
    expect(calls).toEqual([]);
  });

  it("suggest sharing to owners once, until answered either way", async () => {
    const { dismissStatsPrompt, statsSuggestionAllowed } = await load();
    expect(statsSuggestionAllowed("organizer")).toBe(false);
    expect(statsSuggestionAllowed("owner")).toBe(true);
    dismissStatsPrompt();
    expect(statsSuggestionAllowed("owner")).toBe(false);
  });

  it("stop suggesting once an owner chose in the form, even after turning it off again", async () => {
    const { setStatsSharing, statsSuggestionAllowed } = await load();
    setStatsSharing(true);
    expect(statsSuggestionAllowed("owner")).toBe(false);
    setStatsSharing(false);
    expect(statsSuggestionAllowed("owner")).toBe(false);
  });

  it("never suggest when the environment decides", async () => {
    expect((await load({ ANONYMOUS_STATS: "false" })).statsSuggestionAllowed("owner")).toBe(false);
  });
});
